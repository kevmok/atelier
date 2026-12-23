"""The guides and templates must fit the scripts.   python3 -m unittest test_docs   (from this folder)"""

import glob
import json
import os
import re
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import changes  # noqa: E402
import config  # noqa: E402

PAGES = glob.glob(config.GUIDE + "/*.md") + glob.glob(config.GUIDE + "/references/*.md") + [config.ROOT + "/AGENTS.md", config.ROOT + "/README.md"]


class Docs(unittest.TestCase):
    def test_links_between_files_work(self):
        for page in PAGES:
            with open(page, encoding="utf-8") as handle:
                text = handle.read()
            for link in re.findall(r"\]\(([^)#]+?)(?:#[^)]*)?\)", text):
                if not link.startswith("http"):
                    self.assertTrue(os.path.exists(os.path.join(os.path.dirname(page), link)), "%s: %s" % (page, link))

    def test_the_template_settings_are_valid_and_careful(self):
        with open(config.GUIDE + "/templates/settings.json", encoding="utf-8") as handle:
            self.assertEqual(config.checked(json.load(handle)), config.DEFAULTS)

    def test_the_example_channels_are_not_watched(self):
        self.assertEqual(changes.read_watchlist(config.GUIDE + "/templates/watchlist.md"), ([], []))


if __name__ == "__main__":
    unittest.main()
