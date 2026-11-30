import os
import struct
import sys

def find_partinfo(data):
    # Scan 4KB-aligned blocks for common eMMC device name patterns at offset +0x10 (16-byte header)
    for pos in range(0, min(len(data), 0x1000000), 0x1000):
        dev_name = data[pos + 16 : pos + 48].split(b'\x00')[0]
        npart = data[pos + 12]
        if (b'emmc' in dev_name.lower() or b'mmc' in dev_name.lower()) and 5 <= npart <= 64:
            return pos
    return None

def parse_and_extract(dump_path, out_dir="extracted_parts"):
    with open(dump_path, "rb") as f:
        data = f.read()

    base = find_partinfo(data)
    if base is None:
        print("Could not locate partinfo header automatically.")
        return

    magic, cur_ver, old_ver, npart = struct.unpack("<4s4s4sB", data[base : base + 13])
    dev_name = data[base + 16 : base + 48].split(b'\x00')[0].decode(errors="ignore")
    print(f"Found partinfo at 0x{base:X} | Device: {dev_name} | Partitions: {npart}\n")

    os.makedirs(out_dir, exist_ok=True)
    entry_start = base + 16 + 64  # Header (16B) + Device Info (64B)

    print(f"{'ID':<3} {'Name':<18} {'Offset':<12} {'Size':<12} {'Flags':<8}")
    print("-" * 58)


    partitions = []

    for i in range(npart):
        pos = entry_start + (i * 96)
        chunk = data[pos : pos + 96]
        
        name = chunk[0:32].split(b'\x00')[0].decode(errors="ignore")
        offset, size = struct.unpack("<QQ", chunk[32:48])
        flags = struct.unpack("<I", chunk[90:94])[0]

        print(f"{i:<3} {name:<18} 0x{offset:08X}   0x{size:08X}   0x{flags:02X}")

        if size > 0 and (offset + size) <= len(data):
            out_file = os.path.join(out_dir, f"{i:02d}_{name}.bin")
            with open(out_file, "wb") as out:
                out.write(data[offset : offset + size])
                
            partitions.append((name, offset, size, flags, out_file))
    return partitions