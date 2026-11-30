import plyvel

from ddtv_analysis.databases.base import BaseDatabase


class LevelDBDatabase(BaseDatabase):

    def __init__(self, database_path):
        self.database_path = str(database_path)
        self.db = None

    def open(self):
        """Open an existing LevelDB database."""

        if self.db is not None:
            return

        self.db = plyvel.DB(
            self.database_path,
            create_if_missing=False
        )

        print(f"[+] Opened LevelDB: {self.database_path}")

    def close(self):
        """Close the database."""

        if self.db is not None:
            self.db.close()
            self.db = None

            print("[+] Closed LevelDB")

    def iter_records(self):
        """Iterate over all key/value pairs."""

        self._check_open()

        for key, value in self.db:
            yield key, value

    def get(self, key):
        """Retrieve a value using a key."""

        self._check_open()

        if isinstance(key, str):
            key = key.encode("utf-8")

        return self.db.get(key)

    def contains(self, key):
        """Check whether a key exists."""

        self._check_open()

        if isinstance(key, str):
            key = key.encode("utf-8")

        return self.db.get(key) is not None

    def count(self):
        """Count database entries."""

        self._check_open()

        return sum(1 for _ in self.db)

    def iter_prefix(self, prefix):
        """Retrieve records matching a key prefix."""

        self._check_open()

        if isinstance(prefix, str):
            prefix = prefix.encode("utf-8")

        for key, value in self.db.iterator(prefix=prefix):
            yield key, value

    def _check_open(self):

        if self.db is None:
            raise RuntimeError("Database is not open")

    def __enter__(self):

        self.open()
        return self

    def __exit__(self, exc_type, exc_value, traceback):

        self.close()