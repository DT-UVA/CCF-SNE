EXTRACTION_RULES = {

    "data": {
        "type": "filesystem",
        "filesystem": "ext4",
        "files": [
            "/btsvc/fluoride-rtk/rec/bluedroid/bt_config.conf"
        ]
    },
    
    "db8": {
        "type": "database",
        "filesystem": "ext4",
        "database": "leveldb",
        "path": "/var/db8",
    }
}