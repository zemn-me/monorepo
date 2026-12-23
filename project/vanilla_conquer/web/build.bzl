"""Build the complete C++ engine with Emscripten and pinned host toolchains."""

load("//py:rules.bzl", "py_test")

def _engine_impl(ctx):
    cmake = ctx.toolchains["@rules_foreign_cc//toolchains:cmake_toolchain"].data
    ninja = ctx.toolchains["@rules_foreign_cc//toolchains:ninja_toolchain"].data
    node = ctx.toolchains["@rules_nodejs//nodejs:toolchain_type"].nodeinfo.node
    if not cmake.target or not ninja.target or not node:
        fail("The engine build requires hermetic CMake, Ninja, and Node toolchains")
    outputs = [ctx.actions.declare_file(ctx.label.name + "/" + ctx.attr.game + "." + extension) for extension in ["js", "wasm"]]
    config = ctx.actions.declare_file(ctx.label.name + ".json")
    ctx.actions.write(config, json.encode({
        "cmake": cmake.env.get("CMAKE", cmake.path),
        "compiler": ctx.file.compiler.path,
        "game": ctx.attr.game,
        "ninja": ninja.env.get("NINJA", ninja.path),
        "node": node.path,
        "outputs": [file.path for file in outputs],
        "overlay": ctx.file.overlay_marker.dirname,
        "sdl": ctx.file.sdl_marker.dirname,
        "source": ctx.file.marker.dirname,
    }))
    ctx.actions.run(
        executable = ctx.executable._builder,
        arguments = [config.path],
        inputs = depset(ctx.files.srcs + ctx.files.sdl + ctx.files.overlay + ctx.files.sdk + [config, node], transitive = [cmake.target.files, ninja.target.files]),
        tools = [ctx.attr._builder[DefaultInfo].files_to_run],
        outputs = outputs,
        env = {"PYTHONDONTWRITEBYTECODE": "1"},
        mnemonic = "VanillaConquerWebAssembly",
        progress_message = "Cross-compiling %s to WebAssembly" % ctx.attr.game,
    )
    return [
        DefaultInfo(files = depset(outputs)),
        OutputGroupInfo(javascript = depset([outputs[0]]), wasm = depset([outputs[1]])),
    ]

_engine_build = rule(
    implementation = _engine_impl,
    attrs = {
        "compiler": attr.label(allow_single_file = True, cfg = "exec"),
        "game": attr.string(mandatory = True, values = ["vanillara", "vanillatd"]),
        "marker": attr.label(allow_single_file = True),
        "overlay": attr.label_list(allow_files = True),
        "overlay_marker": attr.label(allow_single_file = True),
        "sdk": attr.label(cfg = "exec"),
        "sdl": attr.label_list(allow_files = True),
        "sdl_marker": attr.label(allow_single_file = True),
        "srcs": attr.label_list(allow_files = True),
        "_builder": attr.label(default = ":build_engine", executable = True, cfg = "exec"),
    },
    toolchains = [
        "@rules_foreign_cc//toolchains:cmake_toolchain",
        "@rules_foreign_cc//toolchains:ninja_toolchain",
        "@rules_nodejs//nodejs:toolchain_type",
    ],
)

def engine_build(name, **kwargs):
    """Compare the production engine with an independent rebuild.

    Args:
        name: Production engine target.
        **kwargs: Build inputs and settings shared by both compilations.
    """
    _engine_build(name = name, **kwargs)
    rebuild = name + "_rebuild"

    # Distinct config/output paths force separate actions. Each invocation builds
    # from scratch in a fresh random directory, rather than copying cached outputs.
    _engine_build(name = rebuild, **kwargs)
    py_test(
        name = name + "_reproducibility_test",
        size = "small",
        srcs = ["reproducibility_test.py"],
        main = "reproducibility_test.py",
        args = [
            "--first",
            "$(rootpaths :%s)" % name,
            "--second",
            "$(rootpaths :%s)" % rebuild,
        ],
        data = [":" + name, ":" + rebuild],
    )
