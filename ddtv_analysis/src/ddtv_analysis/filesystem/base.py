from abc import ABC, abstractmethod


class BaseFilesystem(ABC):
    @abstractmethod
    def list_files(self, directory="/"):
        pass

    @abstractmethod
    def exists(self, path):
        pass

    @abstractmethod
    def extract_file(self, source, destination):
        pass