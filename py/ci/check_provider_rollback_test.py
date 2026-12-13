"""Provider rollback constraints apply to active SDK changes of existing provider kinds."""

import unittest

from py.ci.check_provider_rollback import check_rollback


class ProviderRollbackTest(unittest.TestCase):
    def test_prepare_a_binary_without_promoting_the_sdk(self):
        check_rollback({"aws": ("7.55.0", [])}, {"aws": ("7.55.0", ["7.56.0"])})

    def test_check_existing_kinds_and_ignore_new_or_retired_kinds(self):
        main = {"command": ("1.0.0", []), "gcp": ("10.6.0", [])}
        candidate = {"random": ("4.0.0", []), "gcp": ("10.6.0", [])}
        check_rollback(main, candidate)
        candidate["gcp"] = ("10.7.0", ["10.7.0"])
        with self.assertRaisesRegex(ValueError, "main cannot load gcp@10.7.0"):
            check_rollback(main, candidate)


if __name__ == "__main__":
    unittest.main()
