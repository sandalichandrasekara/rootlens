package collector

import (
	"context"
	"fmt"
	"time"

	"github.com/sandalichandrasekara/rootlens/pkg/types"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

type K8sCollector struct {
	clientset      *kubernetes.Clientset
	namespace      string
	eventCollector *EventCollector
}

func NewK8sCollector(kubeconfigPath, namespace string) (*K8sCollector, error) {
	config, err := RESTConfig(kubeconfigPath)
	if err != nil {
		return nil, fmt.Errorf("failed to build kubeconfig: %w", err)
	}

	clientset, err := kubernetes.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create clientset: %w", err)
	}

	collector := &K8sCollector{
		clientset: clientset,
		namespace: namespace,
	}

	// Create EventCollector using the same clientset
	collector.eventCollector = NewEventCollectorWithClientset(clientset, namespace)

	return collector, nil
}

// SetEventCollector allows setting a custom event collector
func (k *K8sCollector) SetEventCollector(ec *EventCollector) {
	k.eventCollector = ec
}

// GetEventCollector returns the event collector (useful for starting/stopping watching)
func (k *K8sCollector) GetEventCollector() *EventCollector {
	return k.eventCollector
}

func (k *K8sCollector) CollectPodMetrics(labelSelector string) ([]types.K8sMetrics, error) {
	ctx := context.Background()

	pods, err := k.clientset.CoreV1().Pods(k.namespace).List(ctx, metav1.ListOptions{
		LabelSelector: labelSelector,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to list pods: %w", err)
	}

	var metrics []types.K8sMetrics

	for _, pod := range pods.Items {
		created := pod.CreationTimestamp.Time
		metric := types.K8sMetrics{
			PodName:     pod.Name,
			Phase:       string(pod.Status.Phase),
			NodeName:    pod.Spec.NodeName,
			CreatedTime: &created,
		}
		populateSpecMetrics(&metric, &pod)

		// Get scheduling time
		for _, condition := range pod.Status.Conditions {
			if condition.Type == corev1.PodScheduled && condition.Status == corev1.ConditionTrue {
				metric.ScheduledTime = &condition.LastTransitionTime.Time
			}
		}

		// Get container start time
		if len(pod.Status.ContainerStatuses) > 0 {
			if pod.Status.ContainerStatuses[0].State.Running != nil {
				startTime := pod.Status.ContainerStatuses[0].State.Running.StartedAt.Time
				metric.ContainerStartTime = &startTime
			}
		}

		// Get ready time
		for _, condition := range pod.Status.Conditions {
			if condition.Type == corev1.PodReady && condition.Status == corev1.ConditionTrue {
				metric.ReadyTime = &condition.LastTransitionTime.Time
			}
		}

		// Extract init container duration from pod status
		metric.InitContainerDuration = k.calculateInitContainerDuration(&pod)

		// Get event-derived metrics if EventCollector is available
		if k.eventCollector != nil {
			k.enrichWithEventMetrics(ctx, &metric, pod.Name)
		}

		metrics = append(metrics, metric)
	}

	return metrics, nil
}

// calculateInitContainerDuration calculates total time spent in init containers
func (k *K8sCollector) calculateInitContainerDuration(pod *corev1.Pod) time.Duration {
	if len(pod.Status.InitContainerStatuses) == 0 {
		return 0
	}

	var totalDuration time.Duration
	for _, initStatus := range pod.Status.InitContainerStatuses {
		// Check if init container has terminated
		if initStatus.State.Terminated != nil {
			started := initStatus.State.Terminated.StartedAt.Time
			finished := initStatus.State.Terminated.FinishedAt.Time
			if !started.IsZero() && !finished.IsZero() {
				totalDuration += finished.Sub(started)
			}
		}
	}

	return totalDuration
}

// enrichWithEventMetrics adds event-derived metrics to the K8sMetrics
func (k *K8sCollector) enrichWithEventMetrics(ctx context.Context, metric *types.K8sMetrics, podName string) {
	// Try to get events from buffer first (faster), fall back to direct API call
	eventSummary, err := k.eventCollector.GetPodEvents(podName, 10*time.Minute)
	if err != nil || len(eventSummary.Events) == 0 {
		// Fall back to direct API call
		eventSummary, err = k.eventCollector.GetPodEventsDirectly(ctx, podName)
		if err != nil {
			return // Silently skip if events unavailable
		}
	}

	// Populate event-derived fields
	metric.ImagePullDuration = eventSummary.ImagePullDuration
	metric.ImagePulled = eventSummary.ImagePulled
	metric.ImageSizeBytes = eventSummary.ImageSizeBytes
	metric.SchedulingAttempts = eventSummary.SchedulingAttempts
	metric.ImagePullErrors = eventSummary.ImagePullErrors
	metric.ImageNotFound = eventSummary.ImageNotFound
	metric.ImagePullBackOff = eventSummary.ImagePullBackOff
	metric.ImageErrorMessage = eventSummary.ImageErrorMessage
	metric.ReadinessProbeFailures = eventSummary.ReadinessFailures
	metric.SchedulingFailureReason = eventSummary.SchedulingReason
}

// populateSpecMetrics copies the pod-spec values the ML explainers use as
// features. Before this they were sent as fixed defaults, so the models never
// saw the real values at inference time.
func populateSpecMetrics(metric *types.K8sMetrics, pod *corev1.Pod) {
	spec := &pod.Spec
	metric.InitContainerCount = len(spec.InitContainers)
	metric.HasNodeSelector = len(spec.NodeSelector) > 0
	metric.HasNodeAffinity = spec.Affinity != nil && spec.Affinity.NodeAffinity != nil
	metric.HasTolerations = len(spec.Tolerations) > 0
	if spec.Priority != nil {
		metric.Priority = *spec.Priority
	}
	if len(spec.Containers) == 0 {
		return
	}
	main := spec.Containers[0]
	if probe := main.ReadinessProbe; probe != nil {
		metric.ReadinessProbePeriodSeconds = probe.PeriodSeconds
		metric.ReadinessProbeTimeoutSeconds = probe.TimeoutSeconds
	}
	for _, c := range spec.Containers {
		if q, ok := c.Resources.Requests[corev1.ResourceCPU]; ok {
			metric.CPURequestMillicores += float64(q.MilliValue())
		}
		if q, ok := c.Resources.Requests[corev1.ResourceMemory]; ok {
			metric.MemoryRequestMB += float64(q.Value()) / (1024 * 1024)
		}
	}
}

// Ping checks that the Kubernetes API is reachable and the namespace's pods
// can be listed. Creating a client does not contact the cluster, so this is
// the only reliable connectivity check.
func (k *K8sCollector) Ping(ctx context.Context) error {
	_, err := k.clientset.CoreV1().Pods(k.namespace).List(ctx, metav1.ListOptions{Limit: 1})
	return err
}
