"""Publish a variable number of Cycles maps from the exported emitter list."""

load("//ts/remix:public_assets.bzl", "PublicAssetsInfo")

# The full-scene Metal survey peaked at 12.6 GiB per Blender process.
# Include unified GPU memory, which RSS alone misses. Fit also holds
# decompressed sector data and the sparse page trees.
_CYCLES_MB = 13 * 1024
_FIT_MB = _CYCLES_MB + 2 * 1024

def _cycles_action(ctx, args, inputs, outputs, mnemonic, memory_mb = _CYCLES_MB, **kwargs):
    common = [
        "-b",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        ctx.file.baker.path,
        "--",
        ctx.file.metadata.path,
        ctx.file.mesh.path,
    ]
    ctx.actions.run(
        executable = ctx.attr._blender[DefaultInfo].files_to_run,
        arguments = common + args,
        inputs = [ctx.file.baker, ctx.file.scene, ctx.file.metadata, ctx.file.mesh] + inputs,
        outputs = outputs,
        mnemonic = mnemonic,
        resource_set = {"memory": memory_mb},
        **kwargs
    )

def _transport_impl(ctx):
    _cycles_action(ctx, [ctx.outputs.out.path], [], [ctx.outputs.out], "CyclesTransport")

def _surface_maps_impl(ctx):
    directory = ctx.actions.declare_directory("receiver_maps" if ctx.file.receivers else "cycles_maps")
    module = ctx.actions.declare_file("receivers.ts" if ctx.file.receivers else "surfaces.ts")
    if ctx.file.receivers:
        surveys = []
        pieces = []
        for phase, workers in [("survey", 4), ("fit", 8)]:
            for i in range(workers):
                stem = "receiver_%s_%d" % (phase, i)
                index = ctx.actions.declare_file(stem + ".json")
                fitting = phase == "fit"
                data = ctx.actions.declare_directory(stem) if fitting else ctx.actions.declare_file(stem + ".bin")
                deps = surveys + ctx.files.receivers if fitting else []
                _cycles_action(
                    ctx,
                    memory_mb = _FIT_MB if fitting else _CYCLES_MB,
                    args = [data.path, index.path, phase, str(i), str(workers)] + ([f.path for f in surveys] if fitting else []),
                    inputs = ctx.files.survey + deps,
                    outputs = [data, index],
                    mnemonic = "CyclesFit" if fitting else "CyclesSurvey",
                    progress_message = "Cycles %s shard %d/%d" % (phase, i + 1, workers),
                )
                if fitting:
                    pieces.extend([data, index])
                else:
                    surveys.extend([data, index])
        ctx.actions.run(
            executable = ctx.attr.merger[DefaultInfo].files_to_run,
            arguments = [directory.path, module.path] + [f.path for f in pieces],
            inputs = pieces,
            outputs = [module, directory],
            mnemonic = "MergeReceiverMaps",
        )
    else:
        _cycles_action(
            ctx,
            args = ["--publish", directory.path, module.path],
            inputs = [],
            outputs = [module, directory],
            mnemonic = "CyclesSurfaceMaps",
        )
    assets = depset([directory])
    return [
        DefaultInfo(files = depset([module])),
        PublicAssetsInfo(public_assets = assets),
        OutputGroupInfo(public_assets = assets),
    ]

_SCENE_ATTRS = {
    "baker": attr.label(allow_single_file = True, mandatory = True),
    "mesh": attr.label(allow_single_file = True, mandatory = True),
    "metadata": attr.label(allow_single_file = True, mandatory = True),
    "scene": attr.label(allow_single_file = True, mandatory = True),
    "_blender": attr.label(default = "//bin/host/blender", executable = True, cfg = "exec"),
}

cycles_transport = rule(
    implementation = _transport_impl,
    attrs = dict(_SCENE_ATTRS, out = attr.output(mandatory = True)),
)

surface_maps = rule(
    implementation = _surface_maps_impl,
    attrs = dict(
        _SCENE_ATTRS,
        receivers = attr.label(allow_single_file = True),
        survey = attr.label(allow_single_file = True),
        merger = attr.label(executable = True, cfg = "exec"),
    ),
)
