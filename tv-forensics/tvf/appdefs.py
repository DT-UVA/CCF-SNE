"""App registry: webOS app ids, display names and the network/storage fingerprints that
let us attribute an event to an app."""
import re

APPS = {
    "youtube.leanback.v4": ("YouTube", ["youtube.com", "ytimg.com", "googlevideo.com", "YouTube", "Cobalt"]),
    "netflix": ("Netflix", ["nflxso.net", "nflxext.com", "nflximg", "netflix.com", "netflix.bin"]),
    "amazon": ("Prime Video", ["primevideo", "aiv-cdn", "aiv-delivery", "amazonvideo"]),
    "com.disney.disneyplus-prod": ("Disney+", ["bamgrid.com", "disneyplus", "dssott.com"]),
    "twitch.adamffdev.v1": ("Twitch (AdFree, sideloaded)", ["twitch.tv", "ttvnw.net", "frankerfacez", "Twitch"]),
    "com.webos.app.lgchannels": ("LG Channels", ["lgchhomeapp", "wurl.com", "amagi.tv", "fast.rakuten.tv",
                                                 "yourchannels", "ottera.tv", "LG Channels", "Stream tuned"]),
    "com.webos.app.sportsteamsettings": ("Sports", ["QCardSports", "Favourite league", "league list"]),
    "com.webos.app.livetv": ("Live TV", []),
    "com.webos.app.browser": ("Web Browser", []),
    "com.miniclip.eightballpool": ("8 Ball Pool", ["miniclip"]),
    "viaplay-lg": ("Viaplay", ["viaplay"]),
    "ui30": ("Rakuten TV", ["rakuten.tv/storage", "images-2.rakuten.tv"]),
    "pathe": ("Pathé Thuis", ["pathe"]),
    "com.apple.appletv": ("Apple TV", ["tv.apple.com"]),
    "com.skyshowtime.tv": ("SkyShowtime", ["skyshowtime"]),
    "tv.solocoo.m7cp": ("CANAL+", ["solocoo"]),
    "com.twin.app.gamingportal": ("LG Gaming Portal", []),
    "com.webos.chromecast": ("Chromecast built-in", ["chromecast"]),
    "airplay": ("AirPlay", []),
    "org.webosbrew.hbchannel": ("Homebrew Channel", ["webosbrew", "hbchannel"]),
    "org.webosbrew.custom-screensaver": ("Custom Screensaver (homebrew)", []),
    "com.webos.app.voiceweb": ("voiceweb (SlopBro exploit entry point)", ["voiceweb", "SlopBro"]),
}

# web origins (WAM storage) -> app id
ORIGIN_APP = [
    (r"lg\.tv\.twitch\.tv|twitch\.tv", "twitch.adamffdev.v1"),
    (r"lgchhomeapp|lgtvcommon\.com.*lgch", "com.webos.app.lgchannels"),
    (r"bamgrid\.com|disney", "com.disney.disneyplus-prod"),
    (r"file://([a-z0-9._-]+?)(-webos)?/?$", None),  # None -> take the captured app id
]

SYSTEM_APPS = {"com.webos.app.home", "com.webos.app.splash", "com.webos.app.spinner", "com.webos.app.toast",
               "com.webos.app.volume", "com.webos.app.alert", "com.webos.app.bootlogo", "com.webos.app.inputcommon",
               "com.webos.app.voice"}


def name(app_id):
    return APPS.get(app_id, (app_id, []))[0]


def app_for_origin(origin):
    for rx, app in ORIGIN_APP:
        m = re.search(rx, origin)
        if m:
            return app or m.group(1)
    return None


def slug(app_id):
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", app_id)
