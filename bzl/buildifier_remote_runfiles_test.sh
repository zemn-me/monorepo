#!/usr/bin/env bash

# --- begin runfiles.bash initialization v3 ---
# Copy-pasted from the Bazel Bash runfiles library v3.
set -uo pipefail; set +e; f=bazel_tools/tools/bash/runfiles/runfiles.bash
# shellcheck disable=SC1090
source "${RUNFILES_DIR:-/dev/null}/$f" 2>/dev/null || \
  source "$(grep -sm1 "^$f " "${RUNFILES_MANIFEST_FILE:-/dev/null}" | cut -f2- -d' ')" 2>/dev/null || \
  source "$0.runfiles/$f" 2>/dev/null || \
  source "$(grep -sm1 "^$f " "$0.runfiles_manifest" | cut -f2- -d' ')" 2>/dev/null || \
  source "$(grep -sm1 "^$f " "$0.exe.runfiles_manifest" | cut -f2- -d' ')" 2>/dev/null || \
  { echo>&2 "ERROR: cannot find $f"; exit 1; }; f=; set -e
# --- end runfiles.bash initialization v3 ---


buildifier="$(rlocation "$BUILDIFIER")"
template="$(rlocation "$RUNNER_TEMPLATE")"
unset BUILD_WORKSPACE_DIRECTORY

# Exercise source discovery and executable lookup with both runfile layouts.
for layout in regular symlink; do
  directory="$TEST_TMPDIR/$layout"
  mkdir -p "$directory"
  sed -e 's|@@BUILDIFIER_SHORT_PATH@@|./buildifier|' \
      -e "s|@@ARGS@@|('-mode=diff' '-lint=warn' '-warnings=all')|" \
      -e 's|@@WORKSPACE@@||' \
      -e 's|@@EXCLUDE_PATTERNS@@||' "$template" > "$directory/runner.bash"
  source_file="$TEST_TMPDIR/$layout.BUILD"
  echo 'filegroup(name="example",srcs=[])' > "$source_file"
  if [[ "$layout" == regular ]]; then
    cp "$buildifier" "$directory/buildifier"
    cp "$source_file" "$directory/BUILD.bazel"
  else
    ln -s "$buildifier" "$directory/buildifier"
    ln -s "$source_file" "$directory/BUILD.bazel"
  fi
  (
    cd "$directory"
    if bash runner.bash > output 2>&1; then
      echo "Buildifier did not reject unformatted input with $layout runfiles" >&2
      exit 1
    fi
    "$buildifier" -mode=fix BUILD.bazel
    bash runner.bash

    # Check formatted input so a formatting error cannot mask a missed directive.
    cat > BUILD.bazel <<'EOF'
# keep this explanation
# gazelle:exclude_extra is not an exclusion
filegroup(
    name = "example",
    srcs = [
        "# gazelle:exclude data",
        "# keep",
    ],
)
EOF
    bash runner.bash
    cat > BUILD.bazel <<'EOF'
# buildifier: disable=gazelle-exclude
# gazelle:exclude generated
filegroup(
    name = "example",
    srcs = [
        "a",  #gazelle:exclude a
    ],
)
#   gazelle:exclude **/*.tmp
EOF
    "$buildifier" -mode=fix BUILD.bazel
    if bash runner.bash > output 2>&1 || [[ $(grep -c 'gazelle-exclude' output) != 3 ]]; then
      cat output >&2
      echo "Expected three Gazelle exclude diagnostics with $layout runfiles" >&2
      exit 1
    fi
    cat > MODULE.bazel <<'EOF'
go_deps.gazelle_override(
    directives = ["gazelle:exclude data/doc.go"],
    path = "example.org/dependency",
)
EOF
    echo 'filegroup(name = "example")' > BUILD.bazel
    if bash runner.bash > output 2>&1 || ! grep -q 'gazelle-exclude' output; then
      cat output >&2
      echo "Expected a Gazelle exclude diagnostic for a module override" >&2
      exit 1
    fi
    : > MODULE.bazel
    cat > BUILD.bazel <<'EOF'
# buildifier: disable=gazelle-keep
# keep
filegroup(
    name = "example",
    srcs = [
        "a",  #keep
    ],  # keep: generated input
)
EOF
    "$buildifier" -mode=fix BUILD.bazel
    if bash runner.bash > output 2>&1 || [[ $(grep -c 'gazelle-keep' output) != 3 ]]; then
      cat output >&2
      echo "Expected three Gazelle keep diagnostics with $layout runfiles" >&2
      exit 1
    fi
    cat > BUILD.bazel <<'EOF'
load("//bzl:rules.bzl", check = "bazel_lint")

package(default_visibility = ["//visibility:private"])

# buildifier: disable=self-lint-only
check(
    name = "bazel_lint",
    srcs = ["BUILD.bazel"],
)
EOF
    if bash runner.bash > output 2>&1 || ! grep -q 'self-lint-only:' output; then
      cat output >&2
      echo "Expected a self-lint diagnostic with $layout runfiles" >&2
      exit 1
    fi

    # A second target or another lint input gives the package a purpose.
    echo 'filegroup(name = "example")' >> BUILD.bazel
    "$buildifier" -mode=fix BUILD.bazel
    bash runner.bash
    cat > BUILD.bazel <<'EOF'
load("//bzl:rules.bzl", "bazel_lint")

bazel_lint(
    name = "bazel_lint",
    srcs = [
        "BUILD.bazel",
        "rules.bzl",
    ],
)
EOF
    bash runner.bash

    echo 'filegroup(name = "example")' > BUILD.bazel

    # Visibility checks need a repository root even for external BUILD templates.
    touch REPO.bazel
    cat > example.BUILD.bazel <<'EOF'
load("//other/private:rules.bzl", "custom_rule")

custom_rule(name = "example")
EOF
    if bash runner.bash > output 2>&1 || ! grep -q 'bzl-visibility' output; then
      cat output >&2
      echo "Expected a private load diagnostic with $layout runfiles" >&2
      exit 1
    fi

    # The no-sandbox mode changes directory before invoking the same tool.
    mkdir nested
    cp BUILD.bazel nested/BUILD.bazel
    touch nested/WORKSPACE
    sed 's|^WORKSPACE=""$|WORKSPACE="nested/WORKSPACE"|' runner.bash > runner-workspace.bash
    bash runner-workspace.bash
  )
done
