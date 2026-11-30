console.log("device_api.js load completed");
var API_TYPE_LUNA = 'luna';
var API_TYPE_CROW = 'crow';
var API_TYPE_REST = 'rest';
// Get
var API_CMD_GET_BOOKMARK = 'GetBookmark';
var API_CMD_GET_RECOMMEND = 'GetRecommend';
var API_CMD_GET_MOSTVISIT = 'GetMostVisit';
var API_CMD_GET_DEVICECONFIG = 'GetDeviceConfig';
var API_CMD_GET_SEARCH_ENGINE = 'GetSearchEngine';

// Luna
var API_CMD_LUNA_APP_INFO = 'luna://com.palm.applicationManager/getAppInfo';
var API_CMD_LUNA_TTS_SPEAK = 'luna://com.webos.service.tts/speak';
var API_CMD_LUNA_SDX_GET_SERVER = 'luna://com.webos.service.sdx/getServer';
var API_CMD_LUNA_AM_LAUNCH = 'luna://com.webos.applicationManager/launch';
var API_CMD_LUNA_AUDIO_SET_VOLUME = 'luna://com.webos.audio/setVolume';
var API_CMD_LUNA_SDX_GET_HHFSR = 'luna://com.webos.service.sdx/getHttpHeaderForServiceRequest';
var API_CMD_LUNA_PREFERENCES_GET_APP_PROPERTY = 'luna://com.palm.preferences/appProperties/getAppProperty';
var API_CMD_LUNA_CM_GET_STATUS = 'luna://com.webos.service.connectionmanager/getStatus';
var API_CMD_LUNA_OS_INFO_QUERY = 'luna://com.webos.service.systemservice/osInfo/query';
// Luna for AD
var API_CMD_LUNA_REQUEST_CONTEXT_INDEX = 'luna://com.webos.service.admanager/requestContextIndex';
var API_CMD_LUNA_REQUEST_BANNER_INFO = 'luna://com.webos.service.admanager/requestBannerInfoWithoutContextIndex';
var API_CMD_LUNA_REQUEST_ASSET_CLICK = 'luna://com.webos.service.admanager/requestAssetClickInfo';
var API_CMD_LUNA_SEND_IMPRESSION_TRACKER = 'luna://com.webos.service.admanager/sendImpressionTracker';
var API_CMD_LUNA_SDX_SEND = 'luna://com.webos.service.sdx/send';

// Do
var API_CMD_DO_OPEN_URL = 'DoOpenURL';
var API_CMD_DO_DELETE_MOSTVISIT_ITEM = 'DeleteMostVisitItem';
var API_CMD_CALL_ACCESSCIBILITYSPEAK = "CallAccessibilitySpeak";
var API_CMD_SEND_NORMAL_LOG = "SendNormalLog";
var API_CMD_SET_FOCUS_TO_LOCATIONBAR = 'SetFocusToLocationBar';
var API_CMD_MOVE_CURSOR_ON_SCROLL = 'MoveCursorOnScroll';

// Request Rest API
var API_CMD_REST_API_SDP_RETRIEVAL = 'RestApiSdpRetrieval';
var API_CMD_REST_API_LGE_SHOPPING = 'RestApiLgeShopping';
var API_CMD_REST_API_REDIRECT_URL = 'RestApiRedirectURL';
//var API_CMD_REST_API_GOOGLE_NEWS_OPENGRAPH

// Normal Log Type
var NORMAL_LOG_TYPE_PORTAL_CONTENT = 'NormalLogPortalContent';
var NORMAL_LOG_TYPE_PORTAL_REQUEST = 'NormalLogPortalRequest';
var NORMAL_LOG_TYPE_SEARCH_ENGINE = 'NormalLogSearchEngine';

// Event
// var API_LISTENER_WEBOS_DEVICE_EVENT = 'webOSDeviceEvent';

var MODE_BROWSER = 'ModeBrowser';
var MODE_CROW_PC = 'ModeCrowPC';
var MODE_CROW_WEBOS = 'ModeCrowWebOS';
var mode_ = MODE_CROW_PC;

var EVENT_STRING_UPDATE = 'EVENT_STRING_UPDATE';

var string_info = [];
var default_string_info = [];

var enable_dummy_data = false;
var device_config = {
  'version': "",
  'country': undefined,
  'language': undefined,
  'half_page': false,
  'multiview_half': false,
  'background': false,
  'soc': '',
  'rtl': false,
  'wee': false,
  'hotel' : false,
  'focus_outline': false,
  'audio_guidance': false,
  'is_focus_navigation_supported': false
};

function IsEnableDummyData() {
  if ((device_config.soc == '' || device_config.soc == undefined) &&
      enable_dummy_data == true)
    return true;
  return false;
}

function DeviceAPI_Request(type, cmd, listener, param, skipCallbackIfLuna = false) {
  let api = { type: type, cmd: cmd, listener: listener, param: param };
  if (type == API_TYPE_LUNA) {
    api['skipCallback'] = skipCallbackIfLuna;
    if (cmd == API_CMD_LUNA_SDX_SEND && IsEnableDummyData()) {
      console.log('cmd', cmd);
      console.log('listener', listener);
      window.dispatchEvent(new CustomEvent(listener,
			  { detail: { type: type, cmd: cmd, listener: listener, param: param, result: {
           errorCode: "E.16", errorText: "invalid service name", returnValue: false } }}));
      return;
    }
  }

  try {
    // requestCrowDeviceApi(JSON.stringify(api));
    // console.log("[DeviceAPI_Request]", JSON.stringify(api));
    RequestCrowNativeApi(JSON.stringify(api));
  } catch (error) {
    console.log("[DeviceAPI_Request]", error, "params:", api);
  }
}

function GetStringWithKey(key) {
  if (string_info[key] === undefined) {
    if (default_string_info[key]) {
      return default_string_info[key];
    } else {
      console.log("[GetStringWithKey] undefined key : ", key);
      return key;
    }
  }

  return string_info[key];
}

function ShowToast(text) {
  let toast = document.getElementById("toast");
  toast.className = "show";
  toast.textContent = text;
  toast.setAttribute("aria-label", text);
  setTimeout(function() {
    toast.className = toast.className.replace("show", "");
  }, 3000);
}

function GetFocusableElementInContent() {
  const startElement = document.querySelector('.content');
  if (!startElement) {
    return null;
  }

  const focusableElements = startElement.querySelectorAll('[tabindex="0"]');
  let index = 0;

  while (index < focusableElements.length) {
    const element = focusableElements[index];
    let parent = element.parentElement;
    let isHidden = false;

    while (parent && parent !== startElement) {
      const style = window.getComputedStyle(parent);
      if (style.display === 'none') {
        isHidden = true;
        break;
      }
      parent = parent.parentElement;
    }

    if (!isHidden) {
      return element;
    }

    index++;
  }

  return null;
}

function GetBrowserVersion() {
  // If the device_config.version is not initialized, 0 is returned.
  return Number(device_config.version.replace(/[^0-9]/g, ""));
}

function IsHalfMode() {
  return device_config.half_page || device_config.multiview_half;
}

function isVisibleOnScreen(el) {
  if (getComputedStyle(el).getPropertyValue("visibility") !== "visible")
    return false;

  const domRect = el.getBoundingClientRect();
  const h = window.innerHeight || document.documentElement.clientHeight;
  const w = window.innerWidth || document.documentElement.clientWidth;
  if (domRect.top < 0) return false;
  if (domRect.bottom > h) return false;
  if (domRect.left < 0) return false;
  if (domRect.right > w) return false;

  const topElement = document.elementFromPoint(
    domRect.left + 3,
    domRect.top + 3
  );
  if (topElement && topElement !== el) {
    const parent = topElement.parentElement;
    if (!parent) return false;
    if (parent !== el) {
      const pparent = parent.parentElement;
      if (pparent !== el) return false;
    }
  }

  let parent = el.parentElement;
  while (parent) {
    if (getComputedStyle(parent).getPropertyValue("visibility") !== "visible")
      return false;
    parent = parent.parentElement;
  }
  return true;
};
