import * as language from '../lang/lang.js';
import { RecommendSite } from './recommend.js';
import { MostVisitSite } from './most_visit.js';
import { SearchBar } from './search_bar.js';
import { Ad } from './ad.js';
// webOS26 MR2 requirement
import { ServerTabContents } from './server_tab_contents.js';
import { Weather } from './weather.js';

let ad;
let weather;
let search_bar;
let recommend;
let most_visit;
let server_contents;
let server_tab_contents;

// string, device_config
let already_get_platform_device = false;
let data_index_device_config = 1;
let data_ready = [false, false];
let initialized = false;
let browser_windowstate = "UNKNOWN";
let is_voice_scroll = false;
let should_change_language = false;
let focused_element;
let lastScrollX = window.scrollX;
let lastScrollY = window.scrollY;

const languageMap = {
  'en': 'en_GB',
  'en_US': 'en_GB',
  'en_JP': 'en_GB',
  'he_IL': 'iw',
  'he': 'iw',
  'nb_NO': 'no',
  'nb': 'no'
};

// for test
// window.addEventListener('keyup', (e) => {
//   switch(e.keyCode) {
//     case 49: // 1
//       dispatchEvent(new CustomEvent('Event_DeviceConfigChanged', {
//         detail: { 'result': {
//           'versoin': "v120",
//           'country': '',
//           'language': 'ko',
//           'half_page': false,
//           'multiview_half': false,
//           'background': false,
//           'soc': '',
//           'rtl': false,
//           'wee': false,
//           'focus_outline': true
//         }}
//       }));
//       break;
//     case 50: // 2
//       dispatchEvent(new CustomEvent('Event_DeviceConfigChanged', {
//         detail: { 'result': {
//           'versoin': "v120",
//           'country': '',
//           'language': 'ja',
//           'half_page': false,
//           'multiview_half': false,
//           'background': false,
//           'soc': '',
//           'rtl': false,
//           'wee': false,
//           'focus_outline': false
//         }}
//       }));
//       break;
//   }
// });

window.addEventListener('DOMContentLoaded', function () {
  console.log("[portal.js][DOMContentLoaded]");
  addEventListener('Event_GetDeviceConfigs', (e) => {
    data_ready[data_index_device_config] = true;
    // device_config is global variable(in devices.js)
    device_config = e.detail.result;
    if (device_config.is_focus_navigation_supported == undefined) {
      device_config.is_focus_navigation_supported = device_config.audio_guidance;
    }
    console.log("[portal.js][Event_GetDeviceConfigs] device_config", device_config);
    let language_code = device_config.language;
    language_code = language_code.replace('-', '_');
    if (languageMap[language_code]) {
      language_code = languageMap[language_code];
      should_change_language = true;
    }
    string_info = language['lang_' + language_code];
    if (string_info === undefined) {
      should_change_language = true;
      string_info = language.lang_en_GB;
    }
    console.log('string_info', string_info);
    console.log("clientWidth ", document.body.clientWidth);
    if (checkBaseDataReady()) {
      Initialize();
      if (weather) {
        if (device_config.country == 'US') {
          weather.SetFahrenheit(true);
        } else {
          weather.SetFahrenheit(false);
        }

        if (should_change_language) {
          should_change_language = false;
          weather.ChangeLanguage(language_code.replace('_', '-'));
        }
      }

      if (device_config.rtl) {
        document.querySelector('.content').dir = 'rtl';
        document.querySelector('#weather-icon').dir = 'rtl';
        document.querySelector('#weather-icon').classList.add('rtl');
        document.querySelector('#weather-icon').classList.remove('ltr');
	document.querySelector('.ad-weather-container').style.flexDirection = 'row-reverse';
      } else {
        document.querySelector('.content').dir = 'ltr';
        document.querySelector('#weather-icon').dir = 'ltr';
        document.querySelector('#weather-icon').classList.add('ltr');
        document.querySelector('#weather-icon').classList.remove('rtl');
	document.querySelector('.ad-weather-container').style.flexDirection = 'row';
      }
    }
    dispatchEvent(new CustomEvent("EventDeviceConfigChanged_FocusNavigationSupport"));
  });
  DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_DEVICECONFIG, 'Event_GetDeviceConfigs', {});

  // device config change event.(e.g local, country, multiview, etc..)
  addEventListener('Event_DeviceConfigChanged', e => OnDeviceConfigChanged(e));
  addEventListener('EventDeviceConfigChanged_Background', (e) => WindowStateChanged(e));
  addEventListener('EventDeviceConfigChanged_RTL', (e) => {
    if (device_config.rtl) {
      document.querySelector('.content').dir = 'rtl';
      document.querySelector('#weather-icon').dir = 'rtl';
      document.querySelector('#weather-icon').classList.add('rtl');
      document.querySelector('#weather-icon').classList.remove('ltr');
      document.querySelector('.ad-weather-container').style.flexDirection = 'row-reverse';
    } else {
      document.querySelector('.content').dir = 'ltr';
      document.querySelector('#weather-icon').dir = 'ltr';
      document.querySelector('#weather-icon').classList.add('ltr');
      document.querySelector('#weather-icon').classList.remove('rtl');
      document.querySelector('.ad-weather-container').style.flexDirection = 'row';
    }
  });
  addEventListener('Event_VoiceScroll', (e) => {
    if (!device_config.is_focus_navigation_supported) {
      return;
    }
    is_voice_scroll = true;
  });
  addEventListener("EventDeviceConfigChanged_FocusNavigationSupport", () => {
    document.activeElement.blur();
    if (device_config.is_focus_navigation_supported) {
      document.body.classList.add("focus-navigation-support");
    } else {
      document.body.classList.remove("focus-navigation-support");
    }
  });
});

function checkBaseDataReady() {
  if (data_ready[data_index_device_config])
    return true;
  return false;
}

function Initialize() {
  if (initialized)
    return;

  console.log("!!!!!!!!!! Initialize !!!!!!!!");
  default_string_info = language.lang_en_GB;

  addEventListener('Event_GetSdxHttpHeader', (e) => {
    if (already_get_platform_device) {
      console.log("[Event_GetSdxHttpHeader] loadDBContent callback has already been executed");
      return;
    }
    already_get_platform_device = true;
    let platform = e.detail.result["X-Device-Platform"];
    let wee = platform[0] === 'C';
    saveDBContent(platform, function(err) {});
    if (!ad || wee === ad.getIsWee()) return;
    ad.setIsWee(wee);
    console.log("Request Ad in GetSdxHttpHeader : ", platform);
    ad.RequestAdAgain();
  });
  loadDBContent(function(err, content) {
    if (already_get_platform_device) {
      console.log("[loadDBContent] GetSdxHttpHeader callback has already been executed");
      return;
    }
     console.log("[loadDBContent] Device Platform : ", content);
     if (err || content === undefined) {
       DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_SDX_GET_HHFSR, 'Event_GetSdxHttpHeader', {});
     } else if (ad) {
       already_get_platform_device = true;
       let wee = (content[0] === 'C');
       if (wee === ad.getIsWee()) return;
       ad.setIsWee(wee);
       console.log("Request Ad in loadDBContent : ", content);
       ad.RequestAdAgain();
     }
  });
  DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_SDX_GET_HHFSR, 'Event_GetSdxHttpHeader', {});
  ad = new Ad('', 'ad-bigbanner');
  weather = new Weather();

  search_bar = new SearchBar();
  addEventListener('click', (e) => {
    e.stopPropagation();
    search_bar.hideKeywordList();
  });

  recommend = new RecommendSite();
  most_visit = new MostVisitSite();

  // webOS26 MR2 requirement
  server_tab_contents = new ServerTabContents();

  initialized = true;
}

function OnDeviceConfigChanged(e) {
  let prev_config = device_config;
  // global variable device_config(in devices.js)
  device_config = e.detail.result;
  if (device_config.is_focus_navigation_supported == undefined) {
    device_config.is_focus_navigation_supported = device_config.audio_guidance;
  }
  console.log('[portal.js][OnDeviceConfigChanged] prev_config', prev_config);
  Object.keys(device_config).forEach(function (key) {
    if (device_config[key] != prev_config[key]) {
      console.log('[portal.js][OnDeviceConfigChanged]', key + " : " + prev_config[key] + " => " + device_config[key]);
      let custom_event = undefined;
      switch (key) {
        case 'language':
        case 'country':
        case 'rtl':
          location.reload();
          break;
        case 'half_page':
        case 'multiview_half':
          custom_event = 'EventDeviceConfigChanged_WindowSize';
          dispatchEvent(new CustomEvent(custom_event));
          break;
        case 'background':
          custom_event = 'EventDeviceConfigChanged_Background';
          dispatchEvent(new CustomEvent(custom_event));
          break;
        case 'wee':
        case 'version':
          break;
        case 'focus_outline':
          custom_event = 'EventDeviceConfigChanged_FocusOutLine';
          dispatchEvent(new CustomEvent(custom_event));
          break;
        case 'audio_guidance':
          custom_event = "EventDeviceConfigChanged_AudioGuidance";
          dispatchEvent(new CustomEvent(custom_event));
          break;
        case 'is_focus_navigation_supported':
          custom_event = "EventDeviceConfigChanged_FocusNavigationSupport";
          dispatchEvent(new CustomEvent(custom_event));
          break;
      }
    }
  });
}

/********************************************************
 * AD
 */
function UpdatePortal(inactive) {
  if (inactive) {
    if (ad) {
      ad.ResetAdTagAndTimer();
      ad.ResetAdInfo();
    }
  } else {
    if (ad) {
      let ad_type = ad.getAdTypeByScrollYoffset(window.pageYOffset);
      if (!ad_type) {
        console.log('Do not request Banner : Maybe  postion is in the middle of the page or half_view');
      } else {
        console.log('Request AdType: ', ad_type);
        ad.RequestAdbanner(ad_type);
      }
    }
    if (recommend) {
      recommend.RequestApi();
    }
    if (most_visit) {
      most_visit.RequestApi();
    }
  }
}

function WindowStateChanged(e) {
  console.log("[WindowStateChanged] FG/BG switching");
  browser_windowstate = device_config.background ? "MINIMIZED" : "FULLSCREEN";
  UpdatePortal((browser_windowstate == "MINIMIZED"));
}

let visibilitychange_timer;
function handleVisibilityChange(e) {
  // When the ScreenSaver is turned on and off, 'document.hidden' changes from true to false
  // and the 'visibilitychange' event is dispatched regardless of browser window state(FG/BG)
  // But, AD should not be update in background. So 'visibilitychange' event is only used for tab switching
  if (GetBrowserVersion() <= 94) {
    if (visibilitychange_timer !== undefined) {
      clearTimeout(visibilitychange_timer);
    }
    visibilitychange_timer = setTimeout(function () {
      if (document.hidden || browser_windowstate == "MINIMIZED")
        return;
      UpdatePortal(false);
    }, 1);
    if (document.hidden)
     UpdatePortal(true);
  } else {
    if (browser_windowstate == "FULLSCREEN") {
      console.log("[handleVisibilityChange] Tab Switching");
      UpdatePortal(document.hidden);
    } else if (browser_windowstate == "UNKNOWN") { // For first launch
      UpdatePortal(document.hidden);
    }
  }
}

document.addEventListener("visibilitychange", handleVisibilityChange, false);

window.addEventListener('scroll', function () {
  if (!ad)
    return;
  ad.HandleScrollEvent();
  if (!device_config.audio_guidance && device_config.is_focus_navigation_supported) {
    const dx = this.window.scrollX - lastScrollX;
    const dy = this.window.scrollY - lastScrollY;
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_MOVE_CURSOR_ON_SCROLL, "", {dx,dy});
  }
  lastScrollX = this.window.scrollX;
  lastScrollY = this.window.scrollY;
});

window.addEventListener('scrollend', function () {
  if (!device_config.is_focus_navigation_supported) {
    return;
  }
  if (is_voice_scroll) {
    is_voice_scroll = false;
    focusOnFirstVisibleElement();
  }
});

window.addEventListener("focus", function() {
  console.log("window event focus!!!!!");
  document.body.classList.remove("blur");
  if (!device_config.is_focus_navigation_supported)
    return;
  
  if (
    document.activeElement === document.body ||
    !isVisibleOnScreen(document.activeElement)
  ) {
    focusOnFirstVisibleElement();
    return;
  }

  if (device_config.audio_guidance && document.activeElement) {
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_CALL_ACCESSCIBILITYSPEAK, "", {
      string: encodeURIComponent(
        document.activeElement.getAttribute("aria-label"),
      ),
      clear: true,
    });
  }
});

window.addEventListener("blur", function() {
  console.log("window event blur!!!!!");
  document.body.classList.add("blur");
  device_config.background = true;
});

let send_impression_timer;
let focus_control_timer;

function startTimer(e) {
  if (!ad)
    return;
  if (ad.getAdCondition(e.target.id) === 1) {
    ad.SetAriaLabel(e.target, true);
    if (focus_control_timer !== undefined) {
      clearTimeout(focus_control_timer);
    }
    focus_control_timer = setTimeout(function () {
      ad.SetAdBannerBorderCssStyle(e.target, true);
      ad.ControlVideoAudio(true);
      ad.ControlRotationTimer(true);
    }, 250);
  }
  if (send_impression_timer !== undefined) {
    clearTimeout(send_impression_timer);
  }
  send_impression_timer = setTimeout(function () {
    ad.CallSendImpressionTracker(e.target.id, true);
  }, 1000);
}

function clearTimer(e) {
  if (!ad)
    return;
  ad.SetAdBannerBorderCssStyle(e.target, false);
  ad.ControlVideoAudio(false);
  ad.ControlRotationTimer(false);
  clearTimeout(send_impression_timer);
  clearTimeout(focus_control_timer);
}

function HandleKeyDown(e) {
  if (!ad)
    return;

  const isRTL = device_config.rtl;
  const nextKey = isRTL ? 'ArrowLeft' : 'ArrowRight';
  const prevKey = isRTL ? 'ArrowRight' : 'ArrowLeft';

  if (e.key === nextKey) {
    e.preventDefault();
    ad.HandleAccessibilityEvent(e.target);
  } else if (e.key === prevKey) {
    e.preventDefault();
    if (document.activeElement === document.getElementById('ad-bigbanner')) {
      let weather_container = document.querySelector('.weather-container');
      if (weather_container) {
        weather_container.focus();
      } else {
        console.error("weather_container not found. Cannot set focus.");
      }
    }
  } else if (e.key === 'ArrowDown') {
    if (document.activeElement === document.getElementById('ad-inline')) {
      let client_height = document.documentElement.clientHeight;
      let ad_inline_elem = document.getElementById('ad-inline');
      let ad_inline_bottom = ad_inline_elem.offsetTop + ad_inline_elem.offsetHeight;
      if (window.pageYOffset + client_height >= ad_inline_bottom) {
        console.log("scroll remaining area !!!!!");
      } else {
        e.preventDefault();
      }
      return;
    }

    e.preventDefault();
    if (document.querySelector('.header').style.display === 'block') {
      document.querySelector('.search-textfield').focus();
    } else if (GetFocusableElementInContent()) {
      GetFocusableElementInContent().focus();
    }
  } else if (e.key === 'ArrowUp') {
    if (document.activeElement === document.getElementById('ad-bigbanner')) {
      e.preventDefault();
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SET_FOCUS_TO_LOCATIONBAR, 'SetFocusToLocationBar', {});
      ad.SetAdBannerBorderCssStyle(document.activeElement, false);
    }
  }
}

for (let ad of document.getElementsByClassName('ad-banner')) {
  ad.addEventListener('focus', startTimer);
  ad.addEventListener('blur', clearTimer);
  ad.addEventListener('mouseenter', startTimer);
  ad.addEventListener('mouseleave', clearTimer);
  ad.addEventListener('keydown', HandleKeyDown);
}

function focusOnFirstVisibleElement() {
  if (isVisibleOnScreen(document.activeElement)) {
    return;
  }

  function compare(el1, el2) {
    const ret1 = el1.getBoundingClientRect();
    const ret2 = el2.getBoundingClientRect();
    if (ret1.top < ret2.top) {
      return true;
    } else if (ret1.top == ret2.top) {
      return ret1.left < ret2.left;
    }
    return false;
  }

  const elements = document.getElementsByTagName("*");
  let target;
  for (let i = 0, max = elements.length; i < max; i++) {
    const el = elements[i];
    if (!isVisibleOnScreen(el) || el.tabIndex < 0) {
      continue;
    } else if (!target) {
      target = el;
      continue;
    }

    if (compare(el, target)) {
      target = el;
    }
  }
  if (target) {
    target.focus();
  }
}

const DB_NAME = 'DevicePlatformDB';
const STORE_NAME = 'platformDevice';
const FILE_KEY = 'DevicePlatformKey';

function openDB(callback) {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = (e) => {
   const db = e.target.result;
   if (!db.objectStoreNames.contains(STORE_NAME)) {
     db.createObjectStore(STORE_NAME);
   }
  }
  request.onsuccess = (e) => callback(null, e.target.result);
  request.onerror = (e) => callback(e.target.error);
}

function saveDBContent(content, callback) {
  openDB(function(err, db) {
    if (err) return callback(err);
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(content, FILE_KEY);
    tx.oncomplete = function() { callback(null); };
    tx.onerror = function(e) { callback(e.target.error); };
  });
}

function loadDBContent(callback) {
  openDB(function(err, db) {
    if (err) return callback(err);
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(FILE_KEY);
    request.onsuccess = function() { callback(null, request.result); };
    request.onerror = function(e) { callback(e.target.error); };
  });
}
