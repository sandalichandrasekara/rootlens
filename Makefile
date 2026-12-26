.PHONY: build run test test-go test-ml test-dashboard test-integration fmt lint clean deps

ML_PYTHON ?= python3

## build: compile the API server and the CLI into bin/
build:
	@mkdir -p bin
	go build -o bin/rootlens-server ./cmd/server
	go build -o bin/rootlens ./cmd/rootlens

## run: start the API server (demo mode when no cluster or RabbitMQ is reachable)
run:
	go run ./cmd/server

## test: Go, Python and dashboard tests
test: test-go test-ml test-dashboard

test-go:
	go vet ./...
	go test -race -count=1 ./...

test-ml:
	cd ml-integration && $(ML_PYTHON) -m pytest -q tests

test-dashboard:
	cd dashboard && CI=true npm test -- --watchAll=false

## test-integration: Go engine against a running ML service on :5000
test-integration:
	go test -count=1 -run Integration -v ./pkg/rca

fmt:
	gofmt -w pkg cmd

lint:
	@command -v golangci-lint >/dev/null || { echo "install golangci-lint"; exit 1; }
	golangci-lint run ./...

clean:
	rm -rf bin/

deps:
	go mod download
