"""Regression tests: adding a wishlist item from the watched-tab search.

Exercises the real ``add_watched_media`` endpoint against a temporary SQLite
database. The scenario that used to break: a wishlist item holds a different
localized title than the external search result (``花样年华`` vs
``In the Mood for Love``), so the duplicate check missed it and the add
created a second row, silently leaving the wishlist entry behind.
"""
import os
import tempfile
import unittest
from pathlib import Path

# ``database`` reads DATABASE_URL at import time; point the import-time engine
# at a throwaway file in the OS temp dir. Every test then overrides the DB
# dependency with its own SQLite database.
os.environ.setdefault(
    "DATABASE_URL",
    f"sqlite:///{Path(tempfile.gettempdir()).as_posix()}/xplora-w2w-import.db",
)

from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine

from main import app
from auth import get_current_user
from deps import get_user_db
from crud.media import get_media, save_wishlist_items
from models import WishlistItem


class WishToWatchedTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.url = f"sqlite:///{self.tmp.name}"
        self.engine = create_engine(self.url, connect_args={"check_same_thread": False})
        SQLModel.metadata.create_all(self.engine)

        self.user = {"id": 17, "username": "probe"}

        def override_db():
            with Session(self.engine) as s:
                yield s

        app.dependency_overrides[get_current_user] = lambda: self.user
        app.dependency_overrides[get_user_db] = override_db
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()
        self.engine.dispose()
        Path(self.tmp.name).unlink(missing_ok=True)

    def _wishlist_item(self, title, tmdb_id=None, year=2000):
        with Session(self.engine) as s:
            return save_wishlist_items(
                [WishlistItem(title=title, year=year, genre="Drama", tmdb_id=tmdb_id)],
                self.user["id"], db=s,
            )[0]

    def _counts(self):
        with Session(self.engine) as s:
            watched, _ = get_media(self.user["id"], status="watched", db=s)
            wish, _ = get_media(self.user["id"], status="wish", db=s)
            return len(watched), len(wish)

    def test_same_title_converts_and_leaves_no_wishlist_row(self):
        self._wishlist_item("花样年华")
        r = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertTrue(body.get("converted_from_wishlist"), body)
        self.assertEqual(body["status"], "watched")
        self.assertEqual(self._counts(), (1, 0))

    def test_localized_titles_differ_but_original_title_matches(self):
        """Wishlist stored the Chinese title, the search result is English.

        The client sends the result's ``original_title`` alongside it, which is
        what lets the server recognize the existing wishlist row.
        """
        self._wishlist_item("花样年华")
        r = self.client.post("/api/media", json={
            "title": "In the Mood for Love",
            "original_title": "花样年华",
            "year": 2000,
            "genre": "Drama",
            "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json().get("converted_from_wishlist"), r.text)
        self.assertEqual(self._counts(), (1, 0))

    def test_year_suffix_in_wishlist_title_still_converts(self):
        self._wishlist_item("花样年华 (2000)")
        r = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json().get("converted_from_wishlist"), r.text)
        self.assertEqual(self._counts(), (1, 0))

    def test_conversion_stamps_tmdb_id_on_the_converted_row(self):
        """A converted row keeps the external ID so later adds match by ID."""
        self._wishlist_item("花样年华")
        r = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 200, r.text)
        with Session(self.engine) as s:
            watched, _ = get_media(self.user["id"], status="watched", db=s)
            self.assertEqual(watched[0].tmdb_id, "843")

    def test_franchise_neighbour_is_not_converted(self):
        """``沙丘`` in the wishlist must not be swallowed by adding ``沙丘2``.

        The wishlist row carries no year here, so only the digit guard can
        keep the two apart.
        """
        self._wishlist_item("沙丘", year=None)
        r = self.client.post("/api/media", json={
            "title": "沙丘2", "year": 2024, "genre": "Sci-Fi", "tmdb_id": "693134",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json().get("converted_from_wishlist"), r.text)
        self.assertEqual(self._counts(), (1, 1))

    def test_franchise_predecessor_is_not_converted(self):
        """The reverse direction: adding ``沙丘`` must not eat ``沙丘2``."""
        self._wishlist_item("沙丘2", year=None)
        r = self.client.post("/api/media", json={
            "title": "沙丘", "year": 2021, "genre": "Sci-Fi", "tmdb_id": "438631",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json().get("converted_from_wishlist"), r.text)
        self.assertEqual(self._counts(), (1, 1))

    def test_title_ending_in_a_year_like_number_is_not_mangled(self):
        """``Blade Runner 2049`` keeps its digits when the year is known."""
        self._wishlist_item("Blade Runner 2049", year=2017)
        r = self.client.post("/api/media", json={
            "title": "Blade Runner 2049", "year": 2017, "genre": "Sci-Fi", "tmdb_id": "335984",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json().get("converted_from_wishlist"), r.text)
        self.assertEqual(self._counts(), (1, 0))

    def test_blade_runner_2049_does_not_swallow_blade_runner(self):
        self._wishlist_item("Blade Runner", year=1982)
        r = self.client.post("/api/media", json={
            "title": "Blade Runner 2049", "year": 2017, "genre": "Sci-Fi", "tmdb_id": "335984",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(r.json().get("converted_from_wishlist"), r.text)
        self.assertEqual(self._counts(), (1, 1))

    def test_already_watched_clears_the_stale_wishlist_row(self):
        """Re-adding something already watched must not strand a wishlist row.

        The request still gets 409 (the item is already watched), but the
        duplicate wishlist entry for the same film is cleaned up first.
        """
        self._wishlist_item("花样年华")
        first = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(first.status_code, 200, first.text)
        # A second wishlist row for the same film (e.g. imported again).
        self._wishlist_item("花样年华")

        r = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 409, r.text)
        self.assertIn("已清理", r.json()["detail"])
        self.assertEqual(self._counts(), (1, 0))

    def test_duplicate_watched_without_stale_wish_keeps_plain_409(self):
        r = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 200, r.text)
        r = self.client.post("/api/media", json={
            "title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 409, r.text)
        self.assertNotIn("已清理", r.json()["detail"])
        self.assertEqual(self._counts(), (1, 0))


class ReplaceWishlistKeepsTmdbIdTests(unittest.TestCase):
    """``/wishlist/replace`` used to drop ``tmdb_id``, creating unaddressable rows."""

    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.engine = create_engine(
            f"sqlite:///{self.tmp.name}", connect_args={"check_same_thread": False}
        )
        SQLModel.metadata.create_all(self.engine)
        self.user = {"id": 17, "username": "probe"}

        def override_db():
            with Session(self.engine) as s:
                yield s

        app.dependency_overrides[get_current_user] = lambda: self.user
        app.dependency_overrides[get_user_db] = override_db
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()
        self.engine.dispose()
        Path(self.tmp.name).unlink(missing_ok=True)

    def test_replace_persists_tmdb_id(self):
        r = self.client.post("/api/wishlist/replace", json={
            "movies": [{"title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843"}],
        })
        self.assertEqual(r.status_code, 200, r.text)
        with Session(self.engine) as s:
            wish, _ = get_media(self.user["id"], status="wish", db=s)
            self.assertEqual(len(wish), 1)
            self.assertEqual(wish[0].tmdb_id, "843")

    def test_replace_then_add_watched_converts_by_id(self):
        self.client.post("/api/wishlist/replace", json={
            "movies": [{"title": "花样年华", "year": 2000, "genre": "Drama", "tmdb_id": "843"}],
        })
        r = self.client.post("/api/media", json={
            "title": "In the Mood for Love", "year": 2000, "genre": "Drama", "tmdb_id": "843",
        })
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(r.json().get("converted_from_wishlist"), r.text)
        with Session(self.engine) as s:
            watched, _ = get_media(self.user["id"], status="watched", db=s)
            wish, _ = get_media(self.user["id"], status="wish", db=s)
            self.assertEqual((len(watched), len(wish)), (1, 0))


if __name__ == "__main__":
    unittest.main(verbosity=2)
