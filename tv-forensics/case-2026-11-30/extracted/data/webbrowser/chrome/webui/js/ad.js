import {Element} from './element.js';

export class Ad extends Element {
  ads_info = {
    "ad-bigbanner": {
      "assets": {},
      "context_index": -1,
      "last_index": -1,
      "video_ad": false,
      "companion": false,
      "condition": -1 // -1 : not request / 0 : in the middle of getting ad / 1 : complete getting ad 
    },
    "ad-inline": {
      "assets": {},
      "context_index": -1,
      "last_index": -1,
      "video_ad": false,
      "companion": false,
      "condition": -1
    }
  };
  ad_banner_focused = false;
  ad_type = {
    //top AD must be 0. the last bottom AD must be the last number
    //So, if you want to add AD in the middle of site,
    //Add index between top AD index and bottom AD index.
    'ad-bigbanner': 0, // top
    'ad-inline': 1 // the last bottom
  };
  // sync call
  request = 0;
  response = 0;
  arrow_btn_visible = false;
  arrow_btn_elem = null;
  ad_elems = [];
  is_wee = false;
  is_hotel = false;
  is_rtl = false;
  is_half_view = false;
  num_of_covers = 0;
  vkb_cover_ad = true;
  ad_stop = false; // video or rotation timer stopped due to scrolling
  is_connected = false;
  rotation_timer;
  orientation;

  constructor(parent, adstyle) {
    super();
    // addEventListener('Event_GetDeviceConfig', e => this.GetDeviceConfig(e));
    // DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_DEVICECONFIG, 'Event_GetDeviceConfig', {});
    addEventListener('Event_PopUpStateChanged', (e) => {
      let ad_type = this.getAdTypeByScrollYoffset(window.pageYOffset);
      if (!ad_type || ad_type !== 'ad-bigbanner' || this.ads_info[ad_type].condition === -1) {
        return;
      }
      this.HandleAdByCover(e.detail.popup_visible);
    });
    addEventListener('EventLunaRequestBannerInfo', e => this.HandlerEventLunaRequestBannerInfo(e));
    addEventListener('EventLunaRequestInlineBannerInfo', e => this.HandlerEventLunaRequestInlineBannerInfo(e));
    addEventListener('EventLunaRequestAssetsClickInfo', e => this.HandlerEventLunaRequestAssetsClickInfo(e));
    addEventListener('EventLunaGetStatus', (e) => {
      console.log("[ad.js][EventLunaGetStatus]", e.detail);
      if (e.detail.result.returnValue) {
        this.is_connected =
            e.detail.result.wired.state === 'connected' ||
            e.detail.result.wifi.state === 'connected';
        console.log("[ad.js] is_connected : ", this.is_connected);
      }
    });
    addEventListener('EventDeviceConfigChanged_WindowSize', (e) => {
      if (this.is_half_view === IsHalfMode())
        return;
      this.is_half_view = IsHalfMode();
      this.num_of_covers = 0;
      this.vkb_cover_ad = false;
      console.log("[ad.js][EventDeviceConfigChanged_WindowSize] is_half_view", this.is_half_view);
      for (let el of document.getElementsByClassName('ad-banner')) {
        el.style.display = this.is_half_view ? 'none' : 'block';
      }
      if (this.is_half_view) {
        console.log(">>>> Hide Ad banner when window size is half");
        this.ResetAdTagAndTimer();
        this.ResetAdInfo();
      } else {
        let ad_type = this.getAdTypeByScrollYoffset(window.pageYOffset);
        if (!ad_type)
          return;
        console.log(">>>> Request Ad banner when  window size is default");
        this.RequestAdbanner(ad_type)
      }
    });
    addEventListener('EventDeviceConfigChanged_RTL', (e) => {
      if (this.is_rtl === device_config.rtl)
	 return;
      console.log("[ad.js][EventDeviceConfigChanged_RTL] is_rtl", device_config.rtl);
      this.UpdateLocales(device_config.rtl);
    });
    addEventListener("Event_VoiceAction", (e) => {
      console.log(`Event_VoiceAction - item_id: ${e.detail.item_id}`);
      if (e.detail.item_id === GetStringWithKey("IDS_PORTAL_PROMOTION")) {
        for (let ad of this.ad_elems) {
          if (!isVisibleOnScreen(ad)) {
            continue;
          }
          console.log(`Event_VoiceAction - visible ad id: ${ad.id}`);
          ad.click();
          return;
        }
        console.log(`Event_VoiceAction - default ad id: ${this.ad_elems[0]?.id}`);
        this.ad_elems[0]?.click();
      }
    });
    this.is_half_view = IsHalfMode();
    this.is_wee = (device_config.wee == undefined) ? false : device_config.wee;
    this.is_hotel = (device_config.hotel == undefined) ? false : device_config.hotel;
    this.is_rtl = device_config.rtl;
    this.arrow_btn_elem = document.getElementById('ad-banner-arrow-button');
    this.orientation = screen.orientation.type;
    this.RegisterEventHandler();
    document.addEventListener('keyboardStateChange', (e) => {
      let adtype = this.getAdTypeByScrollYoffset(window.pageYOffset);
      if (adtype !== 'ad-bigbanner' || this.vkb_cover_ad === false)
        return;
      let ad_boundary = this.ad_elems[0].getBoundingClientRect().height;
      if ('toolbar_y' in e.detail) {
        ad_boundary += e.detail.toolbar_y;
      }
      if ('vkb_y' in e.detail) {
        if (ad_boundary <= e.detail.vkb_y) {
          console.log(">>>> VBK appears. but It does not cover AD");
          this.vkb_cover_ad = false;
          return;
        }
        if (e.detail.visibility) {
          console.log(">>>> VBK appears. It covers AD");
          this.vkb_cover_ad = true;
        }
      }

      this.HandleAdByCover(e.detail.visibility);
    });
    // If this event is dispatched to all tabs, an additional condition is required
    // because RequestAdbanner should only be called when MultiView calls this event.
    if (!document.hidden && !this.is_half_view) {
      this.RequestAdbanner('ad-bigbanner'); // In the constructor, only bigbanner must be requested.
    }
    if (this.is_rtl)
      this.UpdateLocales(this.is_rtl);
    document.getElementById('video_ad').addEventListener("loadeddata", this.VideoLoadedDataFunction.bind(this));
  }

  RequestAdAgain() {
    let ad_type = this.getAdTypeByScrollYoffset(window.pageYOffset);
    if (ad_type) {
      this.ads_info[ad_type].condition = -1;
      this.RequestAdbanner(ad_type);
    }
  }

  setIsWee(wee) { this.is_wee = wee; }
  getIsWee() { return this.is_wee; }

  getAdCondition(adtype) {
    return this.ads_info[adtype].condition;
  }

  getAdTypeByScrollYoffset(scroll_y) {
    if (this.is_half_view || this.orientation === "portrait-primary")
      return null;
  
    let client_height = document.documentElement.clientHeight;
    let ad_inline_elem = document.getElementById('ad-inline');
    let ad_inline_bottom = ad_inline_elem.offsetTop + ad_inline_elem.offsetHeight;
    let ad_type;

    // if there is a gap between toolbar and bigbanner,
    // scroll_y >=0 and scroll_y < the gap
    if (scroll_y == 0) {
      ad_type = 'ad-bigbanner';
    } else if (Math.round(scroll_y) + client_height >= ad_inline_bottom) {
      ad_type = 'ad-inline';
    } else {
      ad_type = null;
      // If there is even a slight amount of scrolling down, the  y of ad-bigbanner is nagative
      if (!this.AlreadyStop() && this.ad_elems[0].getBoundingClientRect().y < 0) {
        this.StopTimerAndVideo();
      }
    }

    return ad_type;
  }

  handleOrientationChange() {
    if (this.orientation === screen.orientation.type)
      return;
    const prev = this.orientation;
    const cur = screen.orientation.type;
    this.orientation = cur;
    if (cur == "portrait-primary") {
      console.log("[handleOrientationChange] Reset AD because of orientation");
      this.ResetAdTagAndTimer();
      this.ResetAdInfo();
    } else {
      if (window.pageYOffset > 0 && window.pageYOffset <= 210) {
        // When switching the screen from portrait mode to landscape mode after slightly scrolling down,
        // the window.pageYOffset still remains the same in landscape mode, but it is not noticeable.
        // Because window.pageYOffset is not 0, AD is not requested.
        // So from the user's perspective, it may feel like an empty space.
        // Therefore, go to top first and then request ad
        console.log("[handleOrientationChange] Go to top first");
        document.body.scrollTop = 0;
        document.documentElement.scrollTop = 0;
        return;
      }
      let ad_type = this.getAdTypeByScrollYoffset(window.pageYOffset);
      if (!ad_type) {
        console.log("[handleOrientationChange] In middle of page");
        return;
      }
      console.log("[handleOrientationChange] Request AD because of orientation");
      this.RequestAdbanner(ad_type);
    }
  }

  RegisterEventHandler() {
    screen.orientation.addEventListener(
      'change', this.handleOrientationChange.bind(this));
    for (let t of Object.keys(this.ad_type)) {
      document.getElementById(t).addEventListener('click', (e)=> {
        if (e.currentTarget.className !== 'ad-banner')
          return;
        this.RequestAssetsClickInfo(e.currentTarget);
      });
      this.ad_elems.push(document.getElementById(t));
    }
    document.getElementById('video_ad').addEventListener('click', (e)=> {
      if (e.target !== e.currentTarget)
        return;
      // video ad is only on bigbanner. Set the param to bigbanner
      this.RequestAssetsClickInfo(this.ad_elems[0]);
    });
    this.arrow_btn_elem.addEventListener('click', (e) => {
      if (e.target !== e.currentTarget)
        return;
      e.stopPropagation();
      let adtype = e.target.parentElement.id;
      console.log('>>>>>>>> Arrow Butoon Click - current AD:', this.ads_info[adtype].last_index);
      this.DisplayNextAd(adtype);
    });
    this.arrow_btn_elem.addEventListener('keydown', (e) => {
      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          this.arrow_btn_elem.classList.remove('hover');
          DeviceAPI_Request(API_TYPE_CROW, API_CMD_SET_FOCUS_TO_LOCATIONBAR, 'SetFocusToLocationBar', {});
          break;
        default:
          break;
      }
    });
    DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_CM_GET_STATUS, 'EventLunaGetStatus', {});

    this.arrow_btn_elem.addEventListener('mouseenter', this.ChangeArrowButton.bind(this));
    this.arrow_btn_elem.addEventListener('mouseleave', this.ChangeArrowButton.bind(this));
  }

  SetAdBannerBorderCssStyle(target, focused) {
    let inset_border = (target.id === 'ad-bigbanner') ? document.getElementById('inset-border') : null;
    if (!focused) {
      if (inset_border)
        inset_border.style.boxShadow = 'none';
      target.style.boxShadow = 'none';
      return;
    }

    // a border is drawn within bigbanner and its width is 6px according to GUI
    if (inset_border)
      inset_border.style.boxShadow = '0 0 0 6px white inset';
    target.style.boxShadow = '0px 20px 24px 0px rgba(0, 0, 0, 0.30)';
  }

  ChangeArrowButton(e) {
    if (!this.arrow_btn_visible)
      return;

    let arrow_btn = this.arrow_btn_elem;
    if (e.type == 'mouseenter') {
      console.log(" <<<<<<<<<<<<<<< IN BTN >>>>>>>>>>>>>");
      this.SetAdBannerBorderCssStyle(this.ad_elems[0], false);
      arrow_btn.classList.add('hover');
    } else if (e.type == 'mouseleave') {
      console.log(" <<<<<<<<<<<<<<< OUT BTN >>>>>>>>>>>>>>");
      this.SetAdBannerBorderCssStyle(this.ad_elems[0], true);
      arrow_btn.classList.remove('hover');
    }
    this.ControlVideoAudio(true);
  }

  HandleScrollEvent() {
    let ad_type = this.getAdTypeByScrollYoffset(window.pageYOffset);
    console.log(">> [HandleScrollEvent] " + ad_type);
    if (!ad_type)
      return;

    if (this.ads_info[ad_type].condition === -1) {
      console.log(">> [HandleScrollEvent] " + ad_type + " is first requested");
      this.RequestAdbanner(ad_type);
      return;
    }

    if (ad_type === 'ad-bigbanner' && this.ads_info[ad_type].condition === 1) {
      console.log(">> [HandleScrollEvent] control timer and video for ad-bigbanner: ", this.AlreadyStop());
      document.getElementById('loading-img').style.display = "none";
      if (this.AlreadyStop())
        this.StartTimerAndVideo();
      else
        this.StopTimerAndVideo();
    }
  }

  UpdateLocales(rtl) {
    console.log('=== UpdateLocales ===');
    this.is_rtl = rtl;
    // In the case of companion ads (video + image),
    // the video and Sponsored are always set on the left and the image and OverlayText are always set on the right, regardless of rtl.
    // So, just change direction sponsored Text and Arrow button
    let el = this.arrow_btn_elem;
    if (this.is_rtl) {
      el.style.right = '';
      el.style.left = '2%';
      // Even though it's ad-weather-container(1900px) + scroll(20px), part of the horizontal line is cut off.
      // In LTR, the weather banner is cut off so it is not problem
      // but in RTL, the ad-banner is on the left, causing the ad banner to be cut off. 
      // Therefore, add some gap. In panels where the issue does not occur, a line of this gap can be seen on the left.
      this.ad_elems[0].style.left = "4px";
    } else {
      el.style.left = '';
      el.style.right = '2%';
      this.ad_elems[0].style.left = "0px";
    }
    this.arrow_btn_elem.style.transform = this.is_rtl ? 'scaleX(-1)' : '';
  }

  SetAriaLabel(focused_element, focused) {
    let str = GetStringWithKey('IDS_PORTAL_PROMOTION');
    if (focused && focused_element.id === 'ad-bigbanner' && this.arrow_btn_visible) {
      str += ' ' + GetStringWithKey('IDS_NEWTAB_PROMOTION_NEXT');}
    focused_element.setAttribute('aria-label', str);
  }

  HandleAccessibilityEvent(focused_element) {
    if (focused_element.id === 'ad-bigbanner' && this.arrow_btn_visible) {
      this.DisplayNextAd(focused_element.id);
    }
  }

  RequestAdbanner(adtype) {
    if (this.ads_info[adtype].condition == 0) {
      return;
    }

    if (this.is_half_view || this.orientation === "portrait-primary") {
      return;
    }
    this.RequestBannerInfo(adtype);
    this.ads_info[adtype].condition = 0;
  }

  RequestBannerInfo(adtype) {
    let params = {
      appId: "com.webos.app.browser",
      slotName: "",
      width: 0,
      height: 0,
      autoSend:false
    }

    if (adtype == 'ad-bigbanner') {
      params.slotName = 'Portal/BrowserCarousel';
      params.width = 1629;
      params.height = 420;
    } else if (adtype = 'ad-inline') {
      params.slotName = 'Portal/BrowserSecondLine';
      params.width = 1770;
      params.height = 221;
    }
    if (this.is_wee) {
      params.slotName += 'Wee2';
    } else if (this.is_hotel) {
      params.slotName += 'Hotel';
    }
    params.slotName += '@Main';

    this.request++;
    if (adtype === 'ad-bigbanner')
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_REQUEST_BANNER_INFO, 'EventLunaRequestBannerInfo', params);
    else if (adtype === 'ad-inline')
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_REQUEST_BANNER_INFO, 'EventLunaRequestInlineBannerInfo', params);
  }

  RequestAssetsClickInfo(target) {
    console.log("[RequestAssetsClickInfo] ", target);
    let adtype = target.id;
    if (adtype === undefined || this.ads_info[adtype].context_index === -1)
      return;

    let index = this.ads_info[adtype].last_index;
    let asset_id = this.ads_info[adtype].assets[index].id;
    let context_index = this.ads_info[adtype].context_index;
    if (asset_id <= 0 || context_index <= 0)
      return;

    let params = {
      contextIndex: context_index,
      appId: "com.webos.app.browser",
      assetId: asset_id
    }
    console.log(adtype + ' - RequestAssetsClickInfo: ', params);
    DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_REQUEST_ASSET_CLICK, 'EventLunaRequestAssetsClickInfo', params, true);
  }

  CallSendImpressionTracker(adtype, hover) {
    if (adtype === undefined || this.ads_info[adtype].context_index === -1)
      return;
    let index = this.ads_info[adtype].last_index;
    let asset_id = this.ads_info[adtype].assets[index].id;
    this.SendImpressionTracker(adtype, asset_id, hover);
  }

  SendImpressionTracker(adtype, asset_id, hover) {
    let params = {
      appId: "com.webos.app.browser",
      contextIndex: this.ads_info[adtype].context_index,
      assetId: asset_id,
      trackingEvent: "creativeView"
    }
    if (hover) {
      params.trackingEvent = "hovering";
    }
    console.log('SendImpressionTracker: ', params);
    DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_SEND_IMPRESSION_TRACKER, 'EventLunaSendImpressionTracker', params, true);
  }

  ResetAdInfo() {
    for(let type of Object.keys(this.ad_type)) {
      this.ads_info[type].assets = {};
      this.ads_info[type].context_index = -1;
      this.ads_info[type].last_index = -1;
      this.ads_info[type].video_ad = false;
      this.ads_info[type].companion = false;
      this.ads_info[type].condition = -1;
    }
  }

  UpdateAdIndex(adtype) {
    let cur_index = this.ads_info[adtype].last_index;
    if (cur_index == (this.ads_info[adtype].assets.length - 1)) {
      this.ads_info[adtype].last_index = 0;
    } else {
      this.ads_info[adtype].last_index++;
    }
  }

  ControlRotationTimer(focused) {
    let adtype = this.getAdTypeByScrollYoffset(window.pageYOffset);
    if (adtype !== 'ad-bigbanner' || this.ads_info[adtype].condition !== 1 || this.AlreadyStop())
      return;

    if (!this.arrow_btn_visible)
      return;

    if (this.rotation_timer)
      clearTimeout(this.rotation_timer);

    if (!focused) {
      let vid = document.getElementById('video_ad');
      if (!this.ads_info[adtype].video_ad || vid.ended) {
        let index = this.ads_info["ad-bigbanner"].last_index;
        this.rotation_timer = setTimeout(() => {
          this.DisplayNextAd(adtype);},
          1000 * this.ads_info["ad-bigbanner"].assets[index].rotationTime);
      }
    }
  }

  ControlVideoAudio(focused) {
    this.ad_banner_focused = focused;
    if (!this.ads_info['ad-bigbanner'].video_ad)
      return;
    let video = document.getElementById('video_ad');
    if (!video.paused)
      video.muted = !focused;
  }

  ResetAdTagAndTimer(ad_type_index = -1) {
    let video = document.getElementById('video_ad');
    if (video) {
      video.width = 0;
      video.height = 0;
      video.pause();
    }
    if (ad_type_index === -1) {
      for (let el of document.getElementsByClassName('ad-banner')) {
        el.style.backgroundImage = '';
      }
    } else {
      this.ad_elems[ad_type_index].style.backgroundImage = '';
    }
    if (this.rotation_timer)
      clearTimeout(this.rotation_timer);

    this.DisplayAdOverlayText(false);
  }

  StartTimerAndVideo() {
    let index = this.ads_info["ad-bigbanner"].last_index;
    console.log(">> StartTimerAndVideo:" + index + "ad_focused:" + this.ad_banner_focused);
    this.ad_stop = false;
    let video = document.getElementById("video_ad");
    if (video && this.ads_info["ad-bigbanner"].video_ad) {
      video.style.display = 'block';
      video.play();
      video.muted = !this.ad_banner_focused;
    }
    if (this.arrow_btn_visible) {
      this.DisplayArrowButton(true);
      this.RotateAdAutomatically(
        this.ads_info["ad-bigbanner"].video_ad,
        1000 * this.ads_info["ad-bigbanner"].assets[index].rotationTime);
    }
  }

  StopTimerAndVideo() {
    console.log(">> StopTimerAndVideo:" + this.ads_info["ad-bigbanner"].last_index);
    if (this.rotation_timer)
      clearTimeout(this.rotation_timer);
    let video = document.getElementById("video_ad");
    if (video && this.ads_info["ad-bigbanner"].video_ad) {
      if (!video.paused)
        video.pause();
    }
    this.ad_stop = true;
  }

  AlreadyStop() {
    return this.ad_stop;
  }

  RotateAdAutomatically(video_ad, rotationTime) {
    let adtype = this.getAdTypeByScrollYoffset(window.pageYOffset);
    if (document.hidden || adtype !== 'ad-bigbanner') {
      console.log("Do not rotate in inactive mode:", adtype);
      return;
    }

    if (video_ad) {
      let vid = document.getElementById("video_ad");
      vid.onended = () => {
        if (!this.ad_banner_focused) {
          this.rotation_timer = setTimeout(() => {
            this.DisplayNextAd(adtype);
          },  rotationTime);
        }
      };
    } else {
      this.rotation_timer = setTimeout(() => {
        this.DisplayNextAd(adtype);
      }, rotationTime);
    }
  }

  DisplayNextAd(adtype = 'ad-bigbanner') {
    let ad_type_index = (adtype === 'ad-bigbanner') ? 0 : 1;
    this.ResetAdTagAndTimer(ad_type_index);
    if (this.rotation_timer)
      clearTimeout(this.rotation_timer);
    this.UpdateAdIndex(adtype);
    let index = this.ads_info[adtype].last_index;
    console.log(" >>> DisplayNextAd : ", index);
    this.DisplayAdBanner(adtype, index);
  }

  VideoLoadedDataFunction(e) {
    e.target.style.display = "block";
    let adtype = this.getAdTypeByScrollYoffset(window.pageYOffset);
    if (document.hidden || adtype !== 'ad-bigbanner')
      return;
    console.log("************* VIDEO LOAD COMPLETE : focused : ", this.ad_banner_focused);
    let ad_obj = this.ads_info[adtype].assets;
    if (ad_obj.autoPlay === undefined || ad_obj.autoPlay) {
      document.getElementById('loading-img').style.display = "none";
      if (this.num_of_covers < 1) {
        e.target.play();
        e.target.muted = !this.ad_banner_focused;
      }
    }
    this.DisplayAdOverlayText(true);
  }

  DisplayLoadingImg(video) {
    video.style.display = "none";
    let img = document.getElementById('loading-img');
    let img_left = (video.width*0.5) / this.ad_elems[0].clientWidth;
    img.style.left = (img_left * 100).toString() + "%";
    img.style.display = "block";
  }

  DisplayVideoAd(adtype, ad_obj) {
    console.log('!!!!!!!!!! video !!!!!!!!!!!');
    let data_url = ad_obj.contentData;
    const video = document.getElementById('video_ad');
    if (ad_obj.height === undefined) {
      video.width = 1453;
      video.height = 375;
    } else {
      video.width = (375 * ad_obj.width) / ad_obj.height;
      video.height = 375;
    }
    this.DisplayLoadingImg(video);
    let source = document.getElementsByTagName("source")[0];
    if (!source) {
      source = document.createElement("source");
      video.appendChild(source);
    }
    source.setAttribute('src', data_url);
    source.setAttribute('type', this.GetMediaOption(ad_obj.id));
    video.load();
    this.SendImpressionTracker(adtype, ad_obj.id, false);
  }

  LoadedImageBanner(e) {
    let index = (e.target.height >= 420) ? 0 : 1;
    let ad_tag = this.ad_elems[index];
    ad_tag.style.backgroundImage= "url('" + e.target.src + "')";
    if (index === 0)
      ad_tag.style.height = '375px';
    else
      ad_tag.style.height = e.target.height.toString() + 'px';
    if (index === 0)
      this.DisplayAdOverlayText(true);
  }

  DisplayImageAd(adtype, ad_obj) {
    console.log('!!!!!!!!!! Image !!!!!!!!!!');
    console.log(ad_obj);
    let ad_type_index = (adtype === "ad-bigbanner") ? 0 : 1;
    let ad_div = this.ad_elems[ad_type_index];
    var img = new Image();
    img.src = ad_obj.contentData;
    img.onload = this.LoadedImageBanner.bind(this);
    img.onerror = function(e) {
      console.log('AD image error:', e);
      ad_div.style.height = '0px';
    }
    if (ad_obj.default_ad === undefined || ad_obj.default_ad === false)
      this.SendImpressionTracker(adtype, ad_obj.id, false);
  }

  DisplayDefaultAdBanner(adtype) {
    let default_img = ['./res/img/bigbanner_default.jpg', ''];
    let ad_type_index = (adtype === "ad-bigbanner") ? 0 : 1;
    let ad_obj = {
      contentData : default_img[ad_type_index],
      default_ad : true
    };
    this.DisplayImageAd(adtype, ad_obj);
    this.DisplayArrowButton(false);
  }

  DisplayAdBanner(adtype, index) {
    document.getElementById('loading-img').style.display = "none";
    if (index == -1 || !this.is_connected) {
      console.log(">>>>> Fail to get AD. Draw default image");
      document.getElementById('video_ad').style.display = "none";
      this.DisplayDefaultAdBanner(adtype);
      return;
    }
    let assets = this.ads_info[adtype].assets;
    let video_ad = false;
    if (assets[index].mime.indexOf('video') != -1) {
      document.getElementById('video_ad').style.display = "block";
      this.DisplayVideoAd(adtype, assets[index]);
      video_ad = true;
    } else {
      document.getElementById('video_ad').style.display = "none";
      this.DisplayImageAd(adtype, assets[index]);
    }
    let companion_ad =
      ((index+1 < assets.length) && assets[index].sequenceId == assets[index+1].sequenceId) ? true : false;
    let rotationTime = 0;
    if (companion_ad) {
      rotationTime = (assets[index].rotationTime > assets[index+1].rotationTime) ?
        assets[index].rotationTime : assets[index+1].rotationTime;
      if (assets[index+1].mime.indexOf('video') != -1) {
        this.DisplayVideoAd(adtype, assets[index+1]);
        video_ad = true;
      } else {
        this.DisplayImageAd(adtype, assets[index+1]);
      }
    } else {
      rotationTime = assets[index].rotationTime;
    }

    this.ads_info[adtype].last_index = companion_ad ? index + 1 : index;
    this.ads_info[adtype].video_ad = video_ad;
    this.ads_info[adtype].companion = companion_ad;
    this.ads_info[adtype].condition = 1;
    console.log(this.ads_info[adtype]);
    let button_visible = this.IsArrowButtonVisible();
    if (adtype === 'ad-bigbanner') {
      this.DisplayArrowButton(button_visible);
      this.SetAdOverlayText(assets[index].overlayText);
    }
    this.DisPlayAdTitle(assets[index].sponsoredText, adtype);
    if (button_visible) {
      this.RotateAdAutomatically(video_ad, rotationTime*1000);
    }
    let log_str = "Companion AD: " + companion_ad + ", Ad Index: " + this.ads_info[adtype].last_index;
    console.log(">>>>>>>> DISPLAY AD :", log_str);
  }

  DisplayArrowButton(visible) {
    console.log('DisplayArrowButton : ', visible);
    this.arrow_btn_visible = visible;
    if (visible) {
      this.arrow_btn_elem.style.display = "block";
    } else {
      this.arrow_btn_elem.style.display = "none";
    }
  }

  SetAdOverlayText(overlayText) {
    console.log(">>>>>>>>>>>>>>>>>>>>>>> SetAdOverlayText:", overlayText);
    let overlay_elem = document.getElementsByClassName('ad-overlaytext')[0];
    if (overlayText === undefined || overlayText === '') {
      overlay_elem.style.display = 'none';
      overlay_elem.innerText = '';
    } else {
      overlay_elem.innerText = overlayText;
    }
  }

  DisplayAdOverlayText(visible) {
    let overlay_elem = document.getElementsByClassName('ad-overlaytext')[0];
    if (!visible || overlay_elem.innerText === undefined || overlay_elem.innerText === '') {
      overlay_elem.style.display = 'none';
    } else {
      overlay_elem.style.display = 'block';
    }
  }

  DisPlayAdTitle(sponsoredText, adtype) {
    let ad_type_index = (adtype === 'ad-bigbanner') ? 0 : 1;
    let title_elem = document.getElementsByClassName('ad-sponsored')[ad_type_index];
    title_elem.style.display = 'block';
    title_elem.innerText = sponsoredText;
    setTimeout(function() {
      title_elem.style.display = 'none';
    }, 15000);

    let ad_elem = this.ad_elems[ad_type_index];
    ad_elem.addEventListener('mouseenter', function() {
      ad_elem.getElementsByClassName('ad-sponsored')[0].style.display = 'block';
      setTimeout(function() {
        ad_elem.getElementsByClassName('ad-sponsored')[0].style.display = 'none';
      }, 15000);
    });
  }

  HandlerEventLunaRequestBannerInfo(e) {
    this.HandleRequestBannerInfo('ad-bigbanner', e);
  }

  HandlerEventLunaRequestInlineBannerInfo(e) {
    this.HandleRequestBannerInfo('ad-inline', e);
  }

  HandlerEventLunaRequestAssetsClickInfo(e) {
    console.log("HandlerEventLunaRequestAssetsClickInfo - ", e.detail.result);
  }

  HandleRequestBannerInfo(adtype, e) {
    this.response++;
    let inactive = document.hidden;
    console.log(adtype + ": RequestBannerInfo - ", e.detail.result);
    if (!e.detail.result.returnValue || inactive) {
      if (!inactive && this.response == this.request) { // Do not need to display default image in inactive case.
        this.DisplayAdBanner(adtype, -1);
      }
      this.ResetAdInfo();
      return;
    }
    this.ads_info[adtype].last_index = 0;
    this.ads_info[adtype].assets = e.detail.result.assets;
    this.ads_info[adtype].context_index = e.detail.result.contextIndex;
    if (adtype === "ad-bigbanner")
      this.ad_stop = false;
    this.DisplayAdBanner(adtype, 0);
  }

  IsArrowButtonVisible() {
    let invisible =
      (this.ads_info['ad-bigbanner'].assets.length == 1 ||
       (this.ads_info['ad-bigbanner'].assets.length == 2 && this.ads_info['ad-bigbanner'].companion));
    return !invisible;
  }

  GetMediaOption(asset_id) {
    let mediaOption = {
      // to get custom event from webKit (actual playing signal from UMS)
      'htmlMediaOption': {
        'useUMSMediaInfo': true
      },
      'option': {
        'transmission': {
          'adInfo': {
            'contextIndex': this.ads_info['ad-bigbanner'].context_index,
            'appId': "com.webos.app.browser",
            'assetId': asset_id
          }
        }
      }
    };
    let media = 'video/mp4;mediaOption=' + escape(JSON.stringify(mediaOption)) + '';
    return media;
  }

  HandleAdByCover(visible) {
    this.num_of_covers = visible ? this.num_of_covers + 1 : this.num_of_covers - 1;
    console.log(">>>>>>>>>>> HandleAdByCover :", this.num_of_covers);
    if (!this.AlreadyStop() && this.num_of_covers > 0)
      this.StopTimerAndVideo();
    else if (this.AlreadyStop() && this.num_of_covers < 1)
      this.StartTimerAndVideo();
  }
}
