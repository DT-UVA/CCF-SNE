import pytsk3
from pathlib import Path

from ddtv_analysis.filesystem.base import BaseFilesystem


class Ext4Filesystem(BaseFilesystem):

    def __init__(self, image_path, offset=0):
        self.image = pytsk3.Img_Info(str(image_path))
        self.fs = pytsk3.FS_Info(
            self.image,
            offset=offset
            )
    def list_files(self, directory="/"):

        results = []
        visited = set()

        def traverse(current_dir, current_path):

            for entry in current_dir:

                try:
                    if entry.info.name is None:
                        continue

                    if entry.info.meta is None:
                        continue

                    name = entry.info.name.name.decode(
                        "utf-8", errors="replace"
                    )

                    if name in (".", ".."):
                        continue

                    inode = entry.info.meta.addr
                    file_type = entry.info.meta.type

                    path = current_path.rstrip("/") + "/" + name

                    # Add file/directory to results
                    results.append(path)

                    # Only recurse into actual directories
                    if file_type != pytsk3.TSK_FS_META_TYPE_DIR:
                        continue

                    # Prevent recursive loops
                    if inode in visited:
                        continue

                    visited.add(inode)

                    try:
                        subdir = self.fs.open_dir(inode=inode)
                        traverse(subdir, path)

                    except Exception as e:
                        print(
                            f"[!] Cannot open directory: {path} "
                            f"(inode={inode}): {e}"
                        )
                        continue

                except Exception as e:
                    print(f"[!] Error processing entry: {e}")
                    continue

        # Open starting directory
        root = self.fs.open_dir(path=directory)

        traverse(root, directory)

        return results

    def exists(self, path):
        try:
            self.fs.open(path=path)
            return True
        except Exception:
            return False

    def extract_file(self, source, destination):
        file_obj = self.fs.open(path=source)

        destination = Path(destination)
        destination.parent.mkdir(
            parents=True,
            exist_ok=True
        )

        size = file_obj.info.meta.size

        with open(destination, "wb") as output:
            offset = 0

            while offset < size:
                chunk = file_obj.read_random(
                    offset,
                    min(1024 * 1024, size - offset)
                )

                if not chunk:
                    raise IOError(f"Failed reading {source}")

                output.write(chunk)
                offset += len(chunk)

        return destination