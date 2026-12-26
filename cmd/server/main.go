package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/joho/godotenv"
	"github.com/sandalichandrasekara/rootlens/pkg/api"
	"github.com/sandalichandrasekara/rootlens/pkg/config"
	"github.com/sandalichandrasekara/rootlens/pkg/metrics"
	"github.com/sandalichandrasekara/rootlens/pkg/storage"
	"github.com/sandalichandrasekara/rootlens/pkg/types"
)

func main() {
	_ = godotenv.Load() // optional .env for local development

	cfg := types.Config{
		RabbitMQ: config.LoadRabbitMQConfig(),
		RCA:      config.DefaultRCAConfig(),
		ML:       config.LoadMLConfig(),
	}

	metrics.MLServiceAvailable.Set(0)
	metrics.QueueDepth.Set(0)
	metrics.QueueConsumers.Set(0)
	metrics.KEDACurrentReplicas.Set(0)
	metrics.KEDADesiredReplicas.Set(0)

	server, err := api.NewServer(storage.NewStore(), cfg)
	if err != nil {
		log.Fatalf("Failed to create server: %v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	server.Start(ctx)

	httpServer := &http.Server{
		Addr:              ":" + envOr("PORT", "8080"),
		Handler:           api.NewRouter(server),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Printf("RootLens API listening on %s", httpServer.Addr)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("Server failed: %v", err)
		}
	}()

	<-ctx.Done()
	log.Print("Shutting down...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		log.Printf("Graceful shutdown failed: %v", err)
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
