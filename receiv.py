#!/usr/bin/env python3
"""
pi_receiver.py - evidence collector, runs on the Raspberry Pi.
 
Listens on a TCP port (point it at the direct TV<->Pi Ethernet link). For each
connection from tv_sender.py it reads a JSON header, streams the raw image to
disk while hashing it (SHA-256 + MD5), reads the JSON trailer with the TV's
source-side hashes, and cross-checks them against what actually arrived. Writes
a per-image JSON log and appends to a session manifest.
 
Run the Pi's evidence disk wiped and dedicated. Keep this link off any other
network (direct cable, static IPs).
 
  python3 pi_receiver.py /mnt/evidence --case 42 --examiner "J. Doe"
  python3 pi_receiver.py /mnt/evidence --host 10.0.0.1 --port 9000
"""
import argparse, datetime, hashlib, json, os, socket, sys
import struct

CHUNK = 4 * 1024 * 1024
 
 
def utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()
 
def read_exact(f, length):
    """Read exactly length bytes or raise EOFError."""
    chunks = []
    remaining = length

    while remaining:
        data = f.read(remaining)

        if not data:
            raise EOFError(
                f"Connection ended with {remaining} bytes still expected"
            )

        chunks.append(data)
        remaining -= len(data)

    return b"".join(chunks)

def handle(conn, addr, args):

    f = conn.makefile("rb")

    header_line = f.readline()

    if not header_line:
        print(f"[{addr}] Empty connection", file=sys.stderr)
        return

    hdr = json.loads(header_line)

    source_type = hdr.get("source_type")
    transport = hdr.get("transport")

    src_name = os.path.basename(
        hdr.get("source", "image").rstrip("/")
    ) or "image"

    tag = (args.case + "_") if args.case else ""

    if source_type == "ramfs_log_archive":
        extension = ".tar"
    else:
        extension = ".img"

    out_path = os.path.join(
        args.outdir,
        f"{tag}{src_name}{extension}"
    )

    if os.path.exists(out_path):
        print(
            f"[{addr}] REFUSING to overwrite {out_path}",
            file=sys.stderr
        )
        return

    print(
        f"[{addr}] Receiving {hdr.get('source')} -> {out_path}",
        file=sys.stderr
    )

    sha = hashlib.sha256()
    md5 = hashlib.md5()
    received = 0
    trailer = {}

    recv_start = utc()

    with open(out_path, "xb") as dst:

        if transport == "chunked_v1":

            # New framed streaming protocol, used for TAR.
            while True:

                frame_header = read_exact(f, 4)
                frame_length = struct.unpack("!I", frame_header)[0]

                # Zero-length frame marks the end of the TAR.
                if frame_length == 0:
                    break

                if frame_length > 16 * 1024 * 1024:
                    raise ValueError(
                        f"Unreasonable frame size: {frame_length}"
                    )

                buf = read_exact(f, frame_length)

                dst.write(buf)
                sha.update(buf)
                md5.update(buf)
                received += len(buf)

                print(
                    f"\r  Received {received} bytes",
                    end="",
                    file=sys.stderr
                )

            # Read length-prefixed JSON trailer.
            trailer_length = struct.unpack(
                "!I", read_exact(f, 4)
            )[0]

            if trailer_length > 1024 * 1024:
                raise ValueError("Trailer is unexpectedly large")

            trailer_bytes = read_exact(f, trailer_length)
            trailer = json.loads(trailer_bytes)

        else:

            # Original protocol: fixed-size RAM and disk transfers.
            size = hdr.get("size")

            if not isinstance(size, int) or size < 0:
                raise ValueError(
                    "Legacy transfer requires a valid non-negative size"
                )

            remaining = size

            while remaining > 0:

                want = min(CHUNK, remaining)
                buf = read_exact(f, want)

                dst.write(buf)
                sha.update(buf)
                md5.update(buf)

                received += len(buf)
                remaining -= len(buf)

                if size:
                    progress = received * 100 // size
                    print(
                        f"\r  {progress:3d}% "
                        f"{received}/{size}",
                        end="",
                        file=sys.stderr
                    )

            # Original newline-terminated JSON trailer.
            tline = f.readline()

            if tline:
                trailer = json.loads(tline)

        dst.flush()
        os.fsync(dst.fileno())

    print(file=sys.stderr)

    recv_sha = sha.hexdigest()
    recv_md5 = md5.hexdigest()

    src_sha = trailer.get("source_sha256")

    expected_size = hdr.get("size")

    size_match = (
        expected_size is None or expected_size == received
    )

    source_hash_matches = (
        src_sha == recv_sha if src_sha else None
    )

    log = {
        "case": args.case,
        "examiner": args.examiner,
        "peer": f"{addr[0]}:{addr[1]}",
        "recv_start_utc": recv_start,
        "recv_end_utc": utc(),
        "output": out_path,
        "source": hdr.get("source"),
        "source_type": source_type,
        "transport": transport,
        "expected_bytes": expected_size,
        "received_bytes": received,
        "trailer_bytes_sent": trailer.get("bytes_sent"),
        "size_match": size_match,
        "received_sha256": recv_sha,
        "received_md5": recv_md5,
        "tv_header": hdr,
        "tv_trailer": trailer,
        "source_hash_matches_received": source_hash_matches
    }

    log_path = out_path + ".receive.json"

    with open(log_path, "w") as lf:
        json.dump(log, lf, indent=2)

    manifest_path = os.path.join(
        args.outdir,
        f"{tag}session_manifest.jsonl"
    )

    with open(manifest_path, "a") as mf:
        mf.write(json.dumps({
            "output": out_path,
            "source": hdr.get("source"),
            "received_bytes": received,
            "size_match": size_match,
            "received_sha256": recv_sha,
            "source_hash_matches_received": source_hash_matches
        }) + "\n")

    ok = (
        size_match
        and trailer.get("bytes_sent") == received
        and source_hash_matches is True
    )

    print(
        f"[{addr}] {'OK' if ok else 'CHECK FAILED'} "
        f"sha256={recv_sha}",
        file=sys.stderr
    )

    print(f"  Log: {log_path}", file=sys.stderr)
 
 
def main():
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("outdir", help="evidence directory on the Pi")
    p.add_argument("--host", default="0.0.0.0", help="bind address (default all)")
    p.add_argument("--port", type=int, default=9000)
    p.add_argument("--case", default="")
    p.add_argument("--examiner", default="")
    p.add_argument("--once", action="store_true", help="exit after one image")
    args = p.parse_args()
    os.makedirs(args.outdir, exist_ok=True)
 
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((args.host, args.port))
    srv.listen(1)
    print(f"Listening on {args.host}:{args.port}  (Ctrl-C to stop)", file=sys.stderr)
    try:
        while True:
            conn, addr = srv.accept()
            try:
                handle(conn, addr, args)
            except Exception as e:  # keep the server alive for the next device
                print(f"[{addr}] error: {e}", file=sys.stderr)
            finally:
                conn.close()
            if args.once:
                break
    except KeyboardInterrupt:
        print("\nStopped.", file=sys.stderr)
    finally:
        srv.close()
 
 
if __name__ == "__main__":
    main()
  