"""Scheduling estimates for native Bazel test actions."""

def test_resources(cpu, memory_gb, *, network = None):
    """Return test execution properties for local Bazel and remote BuildBuddy.

    Args:
        cpu: Estimated number of CPU cores.
        memory_gb: Estimated memory in gigabytes.
        network: Optional test network policy.

    Returns:
        Execution properties selected for the configured scheduler.
    """
    estimates = {
        "test.EstimatedCPU": str(cpu),
        "test.EstimatedMemory": "%dGB" % memory_gb,
    }
    if network:
        estimates["test.network"] = network

    # BuildBuddy treats resources:* as additional custom executor requirements,
    # not aliases for its CPU and memory estimates. Keep those overrides local.
    return select({
        "//bzl:buildbuddy_test_platform": estimates,
        "//conditions:default": estimates | {
            "test.resources:cpu": str(cpu),
            "test.resources:memory": str(memory_gb * 1000),
        },
    })
