import { Category, Article, VODArticle } from './element.js';

const local_server_protocol = "https:";
const local_server_perfix_url = "//tvbrowser.lge.com:81/dxtest/api/";

// os version 체크 여부
var check_os_version_for_tabs = true;
// tab ui는 webOS26 MR2 기능. 이전 버전과 UX 구분 필요.
var tab_enable = false;

const goToTopBtnTemplate = document.getElementById('go-to-top-template');

function addGoToTopButton(targetSelector) {
  const target = document.querySelector(targetSelector);
  if (target == null || target == undefined)
    return;

  console.log("=====================> addGoToTopButton: targetSelector", targetSelector, "target", target);
  const go_to_top = target.querySelector('.go-to-top-container.content-go-to-top');
  // 탭이 활성화될 때마다 버튼이 중복으로 생성되는 것을 방지하기 위해, 해당 탭 내에 이미 버튼이 존재하는지 확인 후 없을 때만 생성
  if (go_to_top == null || go_to_top == undefined)  {
    const clone = goToTopBtnTemplate.content.cloneNode(true);
    const btn = clone.querySelector('.go-to-top-btn');
    btn.setAttribute('aria-label', GetStringWithKey('IDS_ACCNAME_MOVE_TOP'));
    // title is tooltip option
    // btn.setAttribute('title', GetStringWithKey('IDS_ACCNAME_MOVE_TOP'));
    btn.addEventListener('click', (e) => {
      document.body.scrollTop = 0;
      document.documentElement.scrollTop = 0;
      if (device_config.is_focus_navigation_supported) {
        const focusableSelector = [
          'a[href]',
          'button',
          'input',
          'textarea',
          'select',
          'details',
          '[tabindex]:not([tabindex="-1"])'
        ].map(selector => `${selector}:not([disabled])`).join(', ');

        const focusableElements = Array.from(document.querySelectorAll(focusableSelector));
        const firstFocusableElement = focusableElements.find(el => {
          const style = window.getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
        });

        if (firstFocusableElement) {
          firstFocusableElement.focus();
        }
      }
    });
    target.appendChild(clone);  
  }
}

const elementsToObserveIds = [
  'QCARD_CP_OBS', 'NEWS_CP_HAYSTACK', 'QCARD_CP_HAYSTACK',
  'popularContent', 'popularMovie', 'newestMovie', 'LGChannelLiveNews'
];
const elementsToObserveSelector = elementsToObserveIds.map(id => `#${id}`).join(', ');
const observer = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      let content = '';
      switch(entry.target.id) {
        case 'QCARD_CP_OBS':
        case 'NEWS_CP_HAYSTACK':
        case 'QCARD_CP_HAYSTACK':
          content = 'qcard';
          break;
        case 'popularContent':
        case 'popularMovie':
        case 'newestMovie':
          content = 'recommend_vod';
          break;
        case 'LGChannelLiveNews':
          content = 'lg_channel';
          break;
        default:
          break;
      }
      console.log(`Element ${content} ${entry.target.id} is in the viewport.`);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '', {
        logtype: NORMAL_LOG_TYPE_PORTAL_REQUEST,
        portal_req_content: content,
        portal_req_category: entry.target.id
      });
    } else {
      // console.log(`Element ${entry.target.className} ${entry.target.id} is out of the viewport.`);
    }
  });
}, {
  root: null, // Observe based on the viewport
  threshold: 0.3 // Detect when the element is more than 30% visible on the screen
});

// Set MutationObserver
const mutationObserver = new MutationObserver((mutations) => {
  mutations.forEach((mutation) => {
    if (mutation.type === 'childList') {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1 && node.matches(elementsToObserveSelector)) {
          // Register add new element with IntersectionObserver
          observer.observe(node);
          console.log(`New element observed: ${node.id}`);
        }
      });
    }
  });
});

// Specify the parent element to observe
const targetNode = document.querySelector('.server-content'); // specific container where dynamic elements are added
mutationObserver.observe(targetNode, {
  childList: true, // Detect addition/removal of child nodes
  subtree: true    // Detect changes in the subtree
});

// Register existing elements with the IntersectionObserver during the initial load
document.querySelectorAll(elementsToObserveSelector).forEach((element) => {
  observer.observe(element);
  console.log(`Initial element observed: ${element.id}`);
});

// 헬퍼 함수: itemList의 유효성을 검사하는 고차 함수
function withItemListValidation(handler) {
  return (response, container) => {
    // 유효성 검사
    if (!response || !response.itemList || response.itemList.length === 0) {
      console.warn(`Handler for ${container.id} skipped: itemList is empty or invalid.`);
      return; // itemList가 비어있으면 핸들러 실행 중단
    }
    
    // 유효성 검사를 통과하면 원래 핸들러 실행
    handler(response, container);
  };
}

export class ServerTabContents {
  api_info = {
    'qcard': {
      event: 'EventLunaGetQCard',
      tab: 'news', // 렌더링될 컨테이너 ID 명시
      params: {
        serviceName: 'qcard', url: 'getItemList', methodType: 'REQ_SSL_POST_METHOD',
        bodyData: JSON.stringify({requester:'com.webos.app.browser'}), contentType: 'application/json'
      },
      response: undefined,
      test_uri: 'PortalQCard'
    },
    'popularContent': {
      event: 'EventLunaPopularContent',
      tab: 'vod',
      params: {
        serviceName: 'web_browser_rcmd', url: 'recommendShelf', methodType: 'REQ_SSL_POST_METHOD',
        bodyData: JSON.stringify({shelfId: 'popularContent', contentTypes: ['tvshow', 'movie'], contentCount: 4, thumbnailTypes: ['horiz'] }), contentType: 'application/json'
      },
      response: undefined,
      test_uri: 'PortalRecommendShelf'
    },
    'popularMovie': {
      event: 'EventLunaPopularMovie',
      tab: 'vod',
      params: {
        serviceName: 'web_browser_rcmd', url: 'recommendShelf', methodType: 'REQ_SSL_POST_METHOD',
        bodyData: JSON.stringify({shelfId: 'popularMovie', contentTypes: ['tvshow', 'movie'], contentCount: 4, thumbnailTypes: ['verti'] }), contentType: 'application/json'
      },
      response: undefined,
      test_uri: 'PortalRecommendShelf'
    },
    'newestMovie': {
      event: 'EventLunaNewestMovie',
      tab: 'vod',
      params: {
        serviceName: 'web_browser_rcmd', url: 'recommendShelf', methodType: 'REQ_SSL_POST_METHOD',
        bodyData: JSON.stringify({shelfId: 'newestMovie', contentTypes: ['tvshow', 'movie'], contentCount: 4, thumbnailTypes: ['verti'] }), contentType: 'application/json'
      },
      response: undefined,
      test_uri: 'PortalRecommendShelf'
    },
    'lgchannel': {
      event: 'EventLunaGetLGChannel',
      tab: 'news',
      params: {
        serviceName: 'cdp_service_secure', url: 'qcard?type=webNews&count=5', methodType: 'REQ_SSL_GET_METHOD'
      },
      response: undefined,
      test_uri: 'PortalLGChannel'
    }
  };

  // 클래스 외부로 핸들러 맵을 분리하여 재사용성과 명확성을 높임
  eventHandlers = {
    'EventLunaGetLGChannel': withItemListValidation((response, container) => {
      new LGChannelCategory(container, 'LGChannelLiveNews', 'LG_CHANNEL_SHELF', response.itemList);
      this._updateTabStates('button.tab-btn[data-tab=news]');
    }),
    'EventLunaGetQCard': (response, container) => {
      const shelfList = response.qcardService['com.webos.app.browser'].shelfList;
      for (const entry of shelfList) {
        switch (entry.id) {
          case 'NEWS_CP_HAYSTACK':
          case 'QCARD_CP_HAYSTACK':
            if (entry.itemList == undefined || entry.itemList.length == 0) {
              console.warn(`QCard shelf ${entry.id} has no itemList or is empty`);
              continue;
            }
            new QCardShelfCategory(container, entry.id, entry.title, entry.itemList);
            this._updateTabStates('button.tab-btn[data-tab=news]');
            break;
          case 'QCARD_CP_OBS':
            if (entry.itemList == undefined || entry.itemList.length == 0) {
              console.warn(`QCard shelf ${entry.id} has no itemList or is empty`);
              continue;
            }
            new QCardOBSCategory(document.querySelector('.tab-content#obs'), entry.id, entry.title, entry.itemList);
            this._updateTabStates('button.tab-btn[data-tab=obs]');
            break;
        }
      }
    },
    'EventLunaPopularContent': withItemListValidation((response, container) => {
      new RecommendVodCategory(container, 'popularContent', 'RECOMMEND_VOD_SHELF', response.itemList);
      this._updateTabStates('button.tab-btn[data-tab=vod]');
    }),
    'EventLunaPopularMovie': withItemListValidation((response, container) => {
      new RecommendVodCategory(container, 'popularMovie', 'RECOMMEND_VOD_SHELF', response.itemList);
      this._updateTabStates('button.tab-btn[data-tab=vod]');
    }),
    'EventLunaNewestMovie': withItemListValidation((response, container) => {
      new RecommendVodCategory(container, 'newestMovie', 'RECOMMEND_VOD_SHELF', response.itemList);
      this._updateTabStates('button.tab-btn[data-tab=vod]');
    })
  };

  // eventName을 키로 사용하여 api_info의 키와 설정을 빠르게 찾기 위한 맵
  eventMap = new Map();

  // true면 test_uri로 fetch, false면 DeviceAPI_Request. 실제 배포 시 false로 변경 필요.
  is_test_data = false;

  constructor() {
    console.log('ServerTabContents initialized');
    const newsTabButton = document.querySelector(`.tab-btn[data-tab="news"]`);
    if (newsTabButton) {
      newsTabButton.textContent = GetStringWithKey('IDS_PORTAL_NEWS_NEWS');
      newsTabButton.setAttribute('aria-label', GetStringWithKey('IDS_PORTAL_NEWS_NEWS'));
    }

    const vodTabButton = document.querySelector(`.tab-btn[data-tab="vod"]`);
    if (vodTabButton) {
      vodTabButton.textContent = GetStringWithKey('IDS_PORTAL_NEWS_MOVIE');
      vodTabButton.setAttribute('aria-label', GetStringWithKey('IDS_PORTAL_NEWS_MOVIE'));
    }
    this._buildEventMap();
    this._initialize();
  }

  async _initialize() {
    if (check_os_version_for_tabs) {
      try {
        const osInfo = await this._getOSInfo();
        const webos_release = parseFloat(osInfo.webos_release);
        // 11.2(webOS26 MR2) 이상에서 탭 UI 활성화
        if (webos_release >= 11.2) {
          tab_enable = true;
        }
      } catch (error) {
        console.error("Failed to get OS info, proceeding with tabs disabled.", error);
        tab_enable = false;
      }
    } else {
      // 추후 os version 체크 필요 없으면 tab_enable을 true로 설정
      tab_enable = true;
    }

    if (tab_enable) {
      const tabContainer = document.querySelector('.tab-container');
      if (tabContainer) {
        tabContainer.classList.remove('disabled');
      }
      this._initTabs();
    } else {
      const tabContainer = document.querySelector('.tab-container');
      if (tabContainer) {
        tabContainer.classList.add('disabled');
      }
    }

    this._initData();
  }

  _getOSInfo() {
    return new Promise((resolve, reject) => {
      // 타임아웃 핸들러: 5초 안에 응답이 없으면 에러 처리
      const timeoutId = setTimeout(() => {
        reject(new Error("OS info request timed out"));
      }, 3000);

      addEventListener('Event_GetOSInfo', (e) => {
        clearTimeout(timeoutId); // 타임아웃 클리어
        if (e.detail.result && e.detail.result.returnValue !== false) {
          console.log('Received Event_GetOSInfo:', e.detail.result);
          resolve(e.detail.result);
        } else {
          reject(new Error("Failed to get OS info from event"));
        }
      }, { once: true });
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_OS_INFO_QUERY, 'Event_GetOSInfo', {});

      if (device_config.soc == '') {
        console.log("[ServerTabContents] Simulating OS info response for testing (test mode).");
        window.dispatchEvent(new CustomEvent('Event_GetOSInfo', {
          detail: { result: { returnValue: true, webos_release: "11.2" }}
        }));
      }
    });
  }

  _updateTabStates(will_enable_tab) {
    document.querySelector(will_enable_tab).classList.remove('disable');

    if (tab_enable) {
      addGoToTopButton('.tab-container');
    }

    // 탭 우선순위 설정
    const tabPriority = ['news', 'obs', 'vod'];
    let activeTab = null;

    // 우선순위에 따라 활성화할 탭 선택
    for (const tab of tabPriority) {
      // 해당 탭에 연결된 api_info 항목 중 하나라도 데이터가 로드되었는지 확인
      const isContentLoaded = Object.values(this.api_info).some(info => {
        if (info.tab !== tab || !info.response) {
          return false;
        }
        // qcard는 response.qcardService.shelfList, 나머지는 response.itemList를 확인
        const hasQCardData = info.response.qcardService?.shelfList?.length > 0;
        const hasItemData = info.response.itemList?.length > 0;
        return hasQCardData || hasItemData;
      });

      if (isContentLoaded) {
        activeTab = tab;
        break; // 가장 높은 우선순위의 탭을 찾았으므로 루프 중단
      }
    }

    if (!activeTab) return; // 활성화할 탭이 없으면 종료

    // 이미 활성화된 탭이 있는지 확인
    const currentActiveButton = document.querySelector('.tab-btn.active');
    if (currentActiveButton) {
      const currentActiveTab = currentActiveButton.dataset.tab;
      // 새로 활성화될 탭(activeTab)의 우선순위가 현재 활성화된 탭(currentActiveTab)보다 낮은 경우,
      // 탭 변경을 하지 않고 함수를 종료하여 깜빡임을 방지
      if (tabPriority.indexOf(activeTab) > tabPriority.indexOf(currentActiveTab)) {
        return;
      }
    }

    // 모든 탭 버튼과 콘텐츠의 active 클래스를 제거
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));

    // 활성화할 탭에 active 클래스 추가
    const activeButton = document.querySelector(`.tab-btn[data-tab="${activeTab}"]`);
    const activeContent = document.getElementById(activeTab);

    if (activeButton) activeButton.classList.add('active');
    if (activeContent) activeContent.classList.add('active');
  }

  /**
   * eventName을 키로 사용하는 맵을 생성하여 O(1) 조회를 가능
   */
  _buildEventMap() {
    for (const key in this.api_info) {
      const config = this.api_info[key];
      this.eventMap.set(config.event, { key, config });
    }
  }

  /**
   * 탭 UI와 관련된 이벤트 리스너를 초기화
   */
  _initTabs() {
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');

    // Tab 전환 이벤트 리스너
    tabButtons.forEach(button => {
      button.addEventListener('click', function() {
        const targetTab = this.getAttribute('data-tab');
        tabButtons.forEach(btn => btn.classList.remove('active'));
        tabContents.forEach(content => content.classList.remove('active'));
        this.classList.add('active');
        document.getElementById(targetTab).classList.add('active');
      });
    });
  }

  /**
   * 초기 데이터를 비동기적으로 요청
   */
  async _initData() {
    try {
      await this.requestByKey('qcard', this.is_test_data);
      await this.requestByKey('lgchannel', this.is_test_data);
      await this.requestByKey('popularContent', this.is_test_data);
      await this.requestByKey('popularMovie', this.is_test_data);
      await this.requestByKey('newestMovie', this.is_test_data);
    } catch (error) {
      console.error("Failed to initialize data:", error);
    }
  }

  _validateResponse(eventName, e) {
    const result = e.detail.result;
    if (!result || result.returnValue === false) {
      throw new Error(`Received ${eventName} is not available`);
    }
    if (result.serverResponse?.code != 200) {
      throw new Error(`Received ${eventName} serverResponse code is not 200`);
    }
    if (!result.serverResponse.hasOwnProperty("response")) {
      throw new Error(`Received ${eventName} serverResponse has no response property`);
    }
    return result.serverResponse.response;
  }

  responseHandler(eventName, e) {
    try {
      console.log(`Received ${eventName}:`, e.detail.result);
      const rawResponse = this._validateResponse(eventName, e);
      
      const apiEntry = this.eventMap.get(eventName);
      if (!apiEntry) {
        console.error(`No api_info entry found for event: ${eventName}`);
        return;
      }

      const { key, config } = apiEntry;
      const responseData = JSON.parse(rawResponse);
      config.response = responseData; // api_info 객체 내의 설정이 직접 업데이트됨

      const handler = this.eventHandlers[eventName];
      if (handler) {
        const container = document.querySelector(`.tab-content#${config.tab}`);
        if (container) {
          handler(responseData, container);
        } else {
          console.error(`Container with id #${config.tab} not found.`);
        }
      }

      console.log('Updated api_info:', this.api_info);
    } catch (error) {
      console.error(error.message);
    }
  }

  requestByKey(key, is_test = false) {
    return new Promise((resolve, reject) => {
      const requestConfig = this.api_info[key];
      if (!requestConfig) {
        const errorMsg = `No API configuration found for key: ${key}`;
        console.error(errorMsg);
        return reject(new Error(errorMsg));
      }
      
      const eventName = requestConfig.event;
      
      // 리스너는 한 번만 등록
      if (!this.eventMap.get(eventName).listenerAttached) {
        const handler = (e) => {
          this.responseHandler(eventName, e);
          // Promise를 이행하여 비동기 흐름 제어
          resolve(); 
          // 일회성 리스너가 필요하다면 여기서 리스너를 제거할 수도 있습니다.
          // e.currentTarget.removeEventListener(e.type, handler);
        };
        addEventListener(eventName, handler, { once: true }); // once: true 옵션으로 자동 제거
        this.eventMap.get(eventName).listenerAttached = true;
      }

      if (is_test) {
        let url = `${local_server_protocol.replace("s", "")}${local_server_perfix_url}${requestConfig.test_uri}`;
        fetch(url)
          .then(response => response.json())
          .then(json => {
            dispatchEvent(new CustomEvent(eventName, { detail: { result: json } }));
          })
          .catch(error => {
            console.error(`Fetch error for ${key}:`, error);
            reject(error);
          });
      } else {
        // DeviceAPI_Request가 Promise를 반환하지 않는 경우,
        // responseHandler에서 resolve가 호출되기를 기다립니다.
        console.log(`Requesting ${eventName} with params:`, requestConfig.params);
        DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_SDX_SEND, eventName, requestConfig.params);
      }
    });
  }
}


class QCardOBSCategory extends Category {
  constructor(parent, category, str_key, datas) {
    super(parent, category, str_key);
    this.ARTICLE_MAX = 8;
    this.parent_.appendChild(this.holder);
    this.category_title.textContent = str_key;

    for (let [index, item] of datas.entries()) {
      this.articles.push(new QCardOBSArticle(this.items_holder, this.category_, item, this.category_title.textContent));
      if (this.articles.length >= this.ARTICLE_MAX)
        break;
    }
    if (tab_enable == false && this.articles.length >= 0) {
      addGoToTopButton('#' + this.category_);
    }
    this.HandlerWindowResize();
  }
}

class QCardOBSArticle extends Article {
  obsModelNameTag = undefined;
  obsDiscountPriceTag = undefined;
  obsMaxBenefitPriceTag = undefined;

  constructor(parent, category, data, str_key) {
    super(parent, category, str_key);
    parent.appendChild(this.holder);

    this.data_ = data.item;
    this.link_url = this.data_.onClick.deeplinkId;
    this.summary = data.item.titleText;

    // add obs-item class attr for set scale animation
    this.holder.setAttribute('class', 'article-item obs-item virtual-layout');

    this.img_holder.style.cssText = 'height: 420px';
    this.img_tag.setAttribute('src', data.item.image.url);
    this.summary_tag.setAttribute('class', 'obs-summary');
    this.summary_tag.innerHTML = this.summary;
    this.article_tag.removeChild(this.info_tag);
    
    let label = str_key;
    // product
    if (this.data_.contentType == 'product') {
      this.article_tag.style.cssText = 'gap: 6px';
      this.obsModelNameTag = super.createElementWithAttributes('span', { class: 'obs-model-name' });
      this.obsModelNameTag.textContent = this.data_.modelName;
      this.obsDiscountPriceTag = super.createElementWithAttributes('span', { class: 'obs-discount-price' });
      this.obsDiscountPriceTag.textContent = Number(this.data_.discountedPrice).toLocaleString() + this.data_.currency; //'원';
      this.obsMaxBenefitPriceTag = super.createElementWithAttributes('span', { class: 'obs-max-benefit-price' });
      this.obsMaxBenefitPriceTag.textContent = this.data_.priceText + " " + Number(this.data_.maxBenefitPrice).toLocaleString() + this.data_.currency;//'원';
      this.article_tag.appendChild(this.obsModelNameTag);
      this.article_tag.appendChild(this.obsDiscountPriceTag);
      this.article_tag.appendChild(this.obsMaxBenefitPriceTag);

      label += ' ' + this.summary_tag.textContent + ' ' +
                this.obsModelNameTag.textContent + ' ' +
                this.obsDiscountPriceTag.textContent + ' ' +
                this.obsMaxBenefitPriceTag.textContent;
    } else { // banner
      label += ' ' + this.summary_tag.textContent;
    }
    this.holder.setAttribute('aria-label', label);
    
    this.holder.addEventListener('click', (e) => {
      e.stopPropagation();
      let idx = Array.from(this.holder.parentNode.children).indexOf(this.holder);
      let normal_log_params = {
        'logtype': NORMAL_LOG_TYPE_PORTAL_CONTENT, 'menu_name': this.category_,
        'title': encodeURI(this.summary), 'partner': 'OBS', 'location': idx
      }
      console.log('[QCardOBSArticle][Click] normal_log_params', normal_log_params);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '', normal_log_params);

      DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_OPEN_URL, '',
        { url: this.link_url, target: '_self' });
    });
  }
}



class QCardShelfCategory extends Category {
  constructor(parent, category, str_key, datas) {
    super(parent, category, str_key);
    this.ARTICLE_MAX = 8;
    this.parent_.appendChild(this.holder);
    this.category_title.textContent = str_key;

    for (let [index, item] of datas.entries()) {
      this.articles.push(new QCardShelfArticle(this.items_holder, this.category_, item, this.category_title.textContent));
      if (this.articles.length >= this.ARTICLE_MAX)
        break;
    }

    if (tab_enable == false && this.articles.length >= 0) {
      addGoToTopButton('#' + this.category_);
    }
    this.HandlerWindowResize();
  }
}

class QCardShelfArticle extends Article {
  constructor(parent, category, data, str_key) {
    super(parent, category, str_key);
    parent.appendChild(this.holder);

    this.data_ = data;
    this.provider = data.item.category;
    this.summary = data.item.titleText;

    this.summary_tag.textContent = this.summary;
    this.provider_logo_tag.setAttribute('src', data.item.cpLogo.url);
    this.provider_tag.textContent = this.provider;
    this.img_tag.setAttribute('src', data.item.image4k.url);
    this.holder.setAttribute('aria-label', str_key + ' ' + this.summary_tag.textContent);

    this.holder.addEventListener('click', (e) => {
      e.stopPropagation();
      let idx = Array.from(this.holder.parentNode.children).indexOf(this.holder);
      let normal_log_params = {
        'logtype': NORMAL_LOG_TYPE_PORTAL_CONTENT, 'menu_name': this.category_,
        'title': encodeURI(this.summary), 'partner': str_key, 'location': idx
      }
      // console.log('[QCardShelfArticle][Click] normal_log_params', normal_log_params);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '', normal_log_params);
      
      let launch_params = {
        'id': data.item.onClick.targetAppId,
        'autoInstallation': true,
        'params': {
          'contentTarget': data.item.onClick.deeplinkId
        },
        'replaceParams':{
          'deeplinkingParams': {
            'target': '$CONTENTID',
            'value': data.item.onClick.deeplinkId,
            'handleBy': 'app',
            'contentTarget': data.item.onClick.deeplinkId
          }
        }
      }
      // console.log('[QCardShelfArticle][Click] launch_params', launch_params);
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_AM_LAUNCH, 'Event_Undefined', launch_params);
    });
  }
}

class RecommendVodCategory extends Category {
  CATEGORY_TITLE_KEYS = {
    'popularContent': 'IDS_PORTAL_POPULAR_CONTENT',
    'popularMovie': 'IDS_PORTAL_POPULAR_CINEMA',
    'newestMovie': 'IDS_PORTAL_LATEST_CINEMA'
  }
  constructor(parent, category, str_key, datas) {
    super(parent, category, str_key);
    this.parent_.appendChild(this.holder);
    this.category_title.textContent = GetStringWithKey(this.CATEGORY_TITLE_KEYS[this.category_]);
    for (let data of datas) {
      this.articles.push(new RecommendVodArticle(this.items_holder, this.category_, data, this.category_title.textContent));
      if (this.articles.length >= this.ARTICLE_MAX)
        break;
    }
    
    if (tab_enable == false && this.articles.length >= 0) {
      addGoToTopButton('#' + this.category_);
    }
    this.HandlerWindowResize();
  }
}

class RecommendVodArticle extends VODArticle {
  CATEGORY_TITLE_KEYS = {
    'popularContent': 'IDS_PORTAL_POPULAR_CONTENT',
    'popularMovie': 'IDS_PORTAL_POPULAR_CINEMA',
    'newestMovie': 'IDS_PORTAL_LATEST_CINEMA'
  }
  constructor(parent, category, data, str_key) {
    super(parent, category, str_key);
    parent.appendChild(this.holder);

    // console.log("[RecommendShelfArticle]", data);
    this.data_ = data;
    this.summary = data.titleText;
    this.summary_tag.textContent = data.titleText;
    this.img_tag.setAttribute('src', data.image.url);
    this.provider_logo_tag.setAttribute('src', data.cpLogo.url);
    this.holder.setAttribute('aria-label', str_key + ' ' + this.summary_tag.textContent);

    this.holder.addEventListener('click', (e) => {
      e.stopPropagation();
      let idx = Array.from(this.holder.parentNode.children).indexOf(this.holder);
      let normal_log_params = {
        'logtype': NORMAL_LOG_TYPE_PORTAL_CONTENT, 'menu_name': this.category_,
        'title': encodeURI(this.summary), 'partner': str_key, 'location': idx
      }
      // console.log('[RecommendShelfArticle][Click] normal_log_params', normal_log_params);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '', normal_log_params);
      
      let launch_params = {
        'id': data.onClick.targetAppId,
        'autoInstallation': true,
        'params': {
          'contentTarget': data.onClick.deeplinkId
        },
        'replaceParams':{
          'deeplinkingParams': {
            'target': '$CONTENTID',
            'value': data.onClick.deeplinkId,
            'handleBy': 'app',
            'contentTarget': data.onClick.deeplinkId
          }
        }
      }
      // console.log('[RecommendShelfArticle][Click] launch_params', launch_params);
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_AM_LAUNCH, 'Event_Undefined', launch_params);
    });
  }
}

class LGChannelCategory extends Category {
  // category : LGChannelLiveNews
  // str_key : LG_CHANNEL_SHELF
  constructor(parent, category, str_key, datas) {
    super(parent, category, str_key);
    this.ARTICLE_MAX = 4;
    this.parent_.appendChild(this.holder);
    // default title is "LG Channels", but it will be updated by EventGetAppInfoLGChannel
    this.category_title.textContent = "LG Channels";

    // create LGChannelArticles
    for (let [index, data] of datas.entries()) {
      if (index === 0) {
        console.log("[LGChannelCategory] Skip first item for QCard", data);
        continue; // skip first item for QCard
      }
      this.articles.push(new LGChannelArticle(this.items_holder, this.category_, data, "LG Channels"));
      if (this.articles.length >= this.ARTICLE_MAX)
        break;
    }

    if (tab_enable == false && this.articles.length >= 0) {
      addGoToTopButton('#' + this.category_);
    }
    this.HandlerWindowResize();

    addEventListener('EventGetAppInfoLGChannel', (e) => {
      console.log("[LGChannel][EventGetAppInfoLGChannel]", e);
      this.category_title.textContent = e.detail.result.appInfo.title;
      for(let article of this.articles) {
        if (article instanceof LGChannelArticle)
          article.UpdateAriaLabel(e.detail.result.appInfo.title);
      }
    });
    DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_APP_INFO, 'EventGetAppInfoLGChannel', {
      id: 'com.webos.app.lgchannels'
    });
  }
}

class LGChannelArticle extends Article {
  // category : LGChannelLiveNews, LGChannelLiveNews_QCard
  constructor(parent, category, data, str_key) {
    // console.log("[LGChannelArticle]", data, category, str_key);
    super(parent, category, str_key);
    if (data == undefined)
      return;

    this.img_tag.setAttribute('src', data.image.url);
    this.summary_tag.textContent = data.titleText;
    this.provider_logo_tag.setAttribute('src', './res/img/lg_channel.png');
    this.provider_tag.textContent = data.channelInfo.code + ' - ' + data.channelInfo.name;
    // default aria-label is "LG Channels + summary", but it will be updated by EventGetAppInfoLGChannel
    this.UpdateAriaLabel("LG Channels");

    this.lg_channel_param = {
      'id': data.onClick.targetAppId,
      'autoInstallation': true,
      'params': {
        'contentTarget': data.onClick.deeplinkParam,
        'sourceLaunchReason': 'bannerAd',
        'sourceAppId': 'com.webos.app.browser'
      }
    }
    this.holder.addEventListener('click', (e) => {
      e.stopPropagation();
      var idx = Array.from(this.holder.parentNode.children).indexOf(this.holder);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '',
        {
          logtype: NORMAL_LOG_TYPE_PORTAL_CONTENT,
          menu_name: this.category_,
          title: encodeURI(this.summary_tag.textContent),
          partner: 'lgchannels', location: idx
        });

      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_AM_LAUNCH,
        'Event_Undefined', this.lg_channel_param);

      return;
    });
  }

  UpdateAriaLabel(cateogry_title) {
    this.holder.setAttribute('aria-label', cateogry_title + ' ' + this.summary_tag.textContent);
  }
}
