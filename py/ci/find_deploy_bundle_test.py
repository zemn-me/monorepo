"""Cover main bundle reuse and fallback at the GitHub API boundary."""

import unittest

from py.ci.find_deploy_bundle import published_bundle


class PublishedBundleTest(unittest.TestCase):
    def setUp(self):
        self.branch = "gh-readonly-queue/main/pr-42-example"
        self.candidate = {
            "id": 123, "name": "staging-candidate-2", "expired": False,
            "workflow_run": {"id": 42},
        }
        self.run = {
            "event": "merge_group", "path": ".github/workflows/presubmit.yml",
            "run_attempt": 2, "head_branch": self.branch, "head_sha": "abc",
        }
        self.jobs = [{"name": "Build candidate", "conclusion": "success"}]
        self.merge_runs = [{"id": 42, "head_branch": self.branch}]
        self.push_runs = [{"id": 99}]
        self.push_artifacts = [{"id": 456, "name": "deploy-v2-main-abc", "expired": False}]

    def api(self, path, **query):
        if path == "workflows/presubmit.yml/runs":
            self.assertEqual(query, dict(event="merge_group", head_sha="abc"))
            return {"workflow_runs": self.merge_runs}
        if path == "runs/42/artifacts":
            return {"artifacts": [self.candidate]}
        if path == "runs/42/attempts/2":
            return self.run
        if path == "runs/42/attempts/2/jobs":
            return {"jobs": self.jobs}
        if path == "workflows/submit.yml/runs":
            self.assertEqual(query, dict(branch="main", event="push", head_sha="abc"))
            return {"workflow_runs": self.push_runs}
        if path == "runs/99/artifacts":
            self.assertEqual(query, {"name": "deploy-v2-main-abc"})
            return {"artifacts": self.push_artifacts}
        self.fail(f"Unexpected request: {path}")

    def test_promotes_matching_merge_group_before_existing_main_bundle(self):
        self.assertEqual(published_bundle(self.api, "abc"), (42, 123))

    def test_reuses_matching_main_push_if_no_candidate(self):
        self.merge_runs = []
        self.assertEqual(published_bundle(self.api, "abc"), (99, 456))

    def test_no_verified_bundle_means_build_locally(self):
        self.merge_runs = []
        self.push_runs = []
        self.assertIsNone(published_bundle(self.api, "abc"))

    def test_expired_candidate_or_wrong_run_is_not_promoted(self):
        candidate = self.candidate
        for override in [{"expired": True}, {"workflow_run": {"id": 77}}]:
            with self.subTest(override=override):
                self.candidate = candidate | override
                self.assertEqual(published_bundle(self.api, "abc"), (99, 456))

    def test_candidate_for_another_revision_or_workflow_is_not_promoted(self):
        run = self.run
        for override in [{"head_sha": "other"}, {"event": "pull_request"},
                         {"path": ".github/workflows/other.yml"}, {"run_attempt": 3}]:
            with self.subTest(override=override):
                self.run = run | override
                self.assertEqual(published_bundle(self.api, "abc"), (99, 456))

    def test_failed_candidate_is_not_promoted(self):
        self.jobs = [{"name": "Build candidate", "conclusion": "failure"}]
        self.assertEqual(published_bundle(self.api, "abc"), (99, 456))

    def test_other_queue_is_not_promoted(self):
        self.merge_runs = [{"id": 42, "head_branch": "gh-readonly-queue/renovate/pr-42"}]
        self.assertEqual(published_bundle(self.api, "abc"), (99, 456))

    def test_expired_bundle_and_other_revisions_are_misses(self):
        self.merge_runs = []
        self.push_artifacts = [
            {"id": 456, "name": "deploy-v2-main-abc", "expired": True},
            {"id": 457, "name": "deploy-v2-main-older", "expired": False},
        ]
        self.assertIsNone(published_bundle(self.api, "abc"))


if __name__ == "__main__":
    unittest.main()
