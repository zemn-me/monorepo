"""
Wrapper macro to make three separate layers for python applications

Originally from: https://github.com/aspect-build/bazel-examples/blob/863f752396a4c400c311927ce21083f2eee38f30/oci_python_image/py_layer.bzl
"""

load("@aspect_bazel_lib//lib:paths.bzl", "to_rlocation_path")
load("@aspect_bazel_lib//lib:tar.bzl", "mtree_spec", "tar")
load("@rules_oci//oci:defs.bzl", "oci_image")
load("@rules_python//python:defs.bzl", "PyInfo")

# match *only* external repositories that have the string "python"
# e.g. this will match
#   `/hello_world/hello_world_bin.runfiles/rules_python~0.21.0~python~python3_9_aarch64-unknown-linux-gnu/bin/python3`
# but not match
#   `/hello_world/hello_world_bin.runfiles/_main/python_app`
PY_INTERPRETER_REGEX = "\\.runfiles/.*python.*-.*"

# match *only* external pip like repositories that contain the string "site-packages"
SITE_PACKAGES_REGEX = "\\.runfiles/.*/site-packages/.*"

def py_layers(name, binary):
    """Create three layers for a py_binary target: interpreter, third-party dependencies, and application code.

    This allows a container image to have smaller uploads, since the application layer usually changes more
    than the other two.

    Args:
        name: prefix for generated targets, to ensure they are unique within the package
        binary: a py_binary target
    Returns:
        a list of labels for the layers, which are tar files
    """

    # Produce layers in this order, as the app changes most often
    layers = ["interpreter", "packages", "app"]

    # Produce the manifest for a tar file of our py_binary, but don't tar it up yet, so we can split
    # into fine-grained layers for better docker performance.
    mtree_spec(
        name = name + ".mf",
        srcs = [binary],
    )

    native.genrule(
        name = name + ".interpreter_tar_manifest",
        srcs = [name + ".mf"],
        outs = [name + ".interpreter_tar_manifest.spec"],
        cmd = "grep -v '{}' $< | grep '{}' >$@".format(SITE_PACKAGES_REGEX, PY_INTERPRETER_REGEX),
    )

    native.genrule(
        name = name + ".packages_tar_manifest",
        srcs = [name + ".mf"],
        outs = [name + ".packages_tar_manifest.spec"],
        cmd = "grep '{}' $< >$@".format(SITE_PACKAGES_REGEX),
    )

    # Any lines that didn't match one of the two grep above
    native.genrule(
        name = name + ".app_tar_manifest",
        srcs = [name + ".mf"],
        outs = [name + ".app_tar_manifest.spec"],
        cmd = "grep -v '{}' $< | grep -v '{}' >$@".format(SITE_PACKAGES_REGEX, PY_INTERPRETER_REGEX),
    )

    result = []
    for layer in layers:
        layer_target = "{}.{}_layer".format(name, layer)
        result.append(layer_target)
        tar(
            name = layer_target,
            srcs = [binary],
            mtree = "{}.{}_tar_manifest".format(name, layer),
            compress = "gzip",
        )

    return result

_PYTHON = "@bazel_tools//tools/python:toolchain_type"

def _python_config_impl(ctx):
    # The normal launcher needs bash and creates a venv. A read-only distroless
    # image can use the same interpreter and imports directly from runfiles.
    root = "/" + ctx.executable.binary.short_path + ".runfiles/"
    python = ctx.toolchains[_PYTHON].py3_runtime.interpreter
    imports = [root + path for path in ctx.attr.binary[PyInfo].imports.to_list()]
    ctx.actions.write(ctx.outputs.entrypoint, root + to_rlocation_path(ctx, python) + "\n-B\n-u\n")
    ctx.actions.write(ctx.outputs.env, "PYTHONPATH=" + ":".join(imports) + "\n")

_python_config = rule(
    implementation = _python_config_impl,
    attrs = {
        "binary": attr.label(cfg = "target", executable = True, providers = [PyInfo]),
        "entrypoint": attr.output(mandatory = True),
        "env": attr.output(mandatory = True),
    },
    toolchains = [_PYTHON],
)

def py_oci_image(name, binary, tars = [], main_module = None, **kwargs):
    """Layer a Python binary, optionally running a module without a shell."""
    if main_module:
        _python_config(
            name = name + "_python_config",
            binary = binary,
            entrypoint = name + ".python.entrypoint",
            env = name + ".python.env",
        )
        kwargs.update(
            entrypoint = name + ".python.entrypoint",
            env = name + ".python.env",
            cmd = ["-m", main_module],
        )
    oci_image(
        name = name,
        tars = tars + py_layers(name, binary),
        **kwargs
    )
