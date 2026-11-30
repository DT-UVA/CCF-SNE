import os
import struct
import sys
from ddtv_analysis.partinfo import parse_and_extract
from ddtv_analysis.partition import print_all_files
from ddtv_analysis.filesystem.ext4 import Ext4Filesystem
from ddtv_analysis.extractor.rules import EXTRACTION_RULES 
from pathlib import Path
from ddtv_analysis.databases.leveldb import LevelDBDatabase
import ast
import re
import json
OUTPUT_DIR = Path("extracted")

def main():
    # partitions = parse_and_extract("/home/luuk/evidence_ccf_2/mmcblk0.dd")
    # print(partitions)
    partitions = [('db8', 5861408768, 117440512, 1048576, 'extracted_parts/57_db8.bin')]
    for name, _, _, _, path in partitions:
        process_partition(name, path)
    
def process_partition(name, image_path):
    print(f"\n[*] Processing partition: {name}")
    
    if name == "db8":
        process_db8(image_path)
        return
    
    try:
        fs = Ext4Filesystem(image_path)

    except Exception as e:
        print(f"[!] Failed opening {name}: {e}")
        return

    rules = EXTRACTION_RULES.get(name, [])

    for file_path in rules:

        if not fs.exists(file_path):
            print(f"[-] Missing: {file_path}")
            continue

        destination = (
            OUTPUT_DIR /
            name /
            file_path.lstrip("/")
        )

        try:
            fs.extract_file(file_path, destination)
            print(f"[+] Extracted: {file_path}")

        except Exception as e:
            print(f"[!] Failed: {file_path}: {e}")

def process_db8(image_path):

    # Extract LevelDB directory from ext4
    ext4 = Ext4Filesystem(image_path)

    database_path = "/vardb/main"
    output_path = Path("./output/db8")


    files = ext4.list_files(database_path)

    for source in files:

        entry = ext4.fs.open(path=source)

        if entry.info.meta.type != 1:
            continue

        relative = Path(source).relative_to(database_path)

        destination = output_path / relative

        ext4.extract_file(source, destination)

    # Open extracted LevelDB
    with LevelDBDatabase(output_path) as db:

        for key, value in db.iter_records():
            print("KEY:", key)
            print("VALUE:", extract_strings(value))
            

def extract_strings(data):
    return [
        s.decode("utf-8", errors="replace")
        for s in re.findall(rb'[\x20-\x7e]{3,}', data)
    ]


def decode_database(file_path):

    records = []
    current = {}

    with open(file_path, "r", encoding="utf-8") as f:

        for line in f:

            if line.startswith("KEY:"):

                if current:
                    records.append(current)

                raw = ast.literal_eval(
                    line.split("KEY:", 1)[1].strip()
                )

                current = {
                    "key_raw": raw.hex(),
                    "key_strings": extract_strings(raw)
                }

            elif line.startswith("VALUE:"):

                raw = ast.literal_eval(
                    line.split("VALUE:", 1)[1].strip()
                )

                current["value_raw"] = raw.hex()
                current["value_strings"] = extract_strings(raw)

    if current:
        records.append(current)

    return records

