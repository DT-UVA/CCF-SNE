import pytsk3




def list_files(directory, fs, path="/"):
    for entry in directory:

        if entry.info.name is None:
            continue

        name = entry.info.name.name.decode(
            "utf-8", errors="replace"
        )

        if name in (".", ".."):
            continue

        if entry.info.meta is None:
            continue

        full_path = path.rstrip("/") + "/" + name

        print(full_path)

        if entry.info.meta.type == pytsk3.TSK_FS_META_TYPE_DIR:
            subdir = fs.open_dir(inode=entry.info.meta.addr)
            list_files(subdir, fs, full_path)

def print_all_files(partition):
    IMAGE = partition
    PARTITION_START = 0  # Starting sector
    SECTOR_SIZE = 512

    img = pytsk3.Img_Info(IMAGE)

    fs = pytsk3.FS_Info(
        img,
        offset=PARTITION_START * SECTOR_SIZE
    )

    # Start from filesystem root
    root = fs.open_dir(path="/")
    list_files(root, fs)