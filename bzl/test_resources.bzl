"""Scheduling estimates for native Bazel test actions."""

def test_resources(cpu, memory_gb):
    """Return test execution properties for local Bazel and remote BuildBuddy."""

    # Bazel creates TestRunner itself. Its ResourceSet accepts overrides via
    # exec_properties. Scope both schedulers' hints to the test execution group.
    return {
        "test.EstimatedCPU": str(cpu),
        "test.EstimatedMemory": "%dGB" % memory_gb,
        "test.resources:cpu": str(cpu),
        "test.resources:memory": str(memory_gb * 1000),
    }
