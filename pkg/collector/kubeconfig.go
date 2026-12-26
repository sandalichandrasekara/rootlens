package collector

import (
	"fmt"
	"os"
	"path/filepath"

	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
)

// RESTConfig resolves Kubernetes client configuration in this order:
//
//  1. the explicit kubeconfigPath, if given
//  2. the KUBECONFIG environment variable
//  3. in-cluster service-account credentials (when running inside a pod)
//  4. ~/.kube/config
//
// Before this, the API always read ~/.kube/config. Inside a cluster that file
// does not exist, so every collector failed and the server silently fell back
// to simulated data.
func RESTConfig(kubeconfigPath string) (*rest.Config, error) {
	if kubeconfigPath == "" {
		kubeconfigPath = os.Getenv("KUBECONFIG")
	}
	if kubeconfigPath != "" {
		return clientcmd.BuildConfigFromFlags("", kubeconfigPath)
	}
	if os.Getenv("KUBERNETES_SERVICE_HOST") != "" {
		return rest.InClusterConfig()
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, fmt.Errorf("no kubeconfig: %w", err)
	}
	path := filepath.Join(home, ".kube", "config")
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("no kubeconfig found at %s and not running in a cluster", path)
	}
	return clientcmd.BuildConfigFromFlags("", path)
}
