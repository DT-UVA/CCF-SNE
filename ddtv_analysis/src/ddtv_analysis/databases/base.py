from abc import ABC, abstractmethod


class BaseDatabase(ABC):

    @abstractmethod
    def open(self):
        pass

    @abstractmethod
    def close(self):
        pass

    @abstractmethod
    def iter_records(self):
        pass

    @abstractmethod
    def get(self, key):
        pass