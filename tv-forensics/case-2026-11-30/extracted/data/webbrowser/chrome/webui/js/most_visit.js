import { Element } from './element.js';

const mostVisitTemplate = document.getElementById('most-visit-item-template');

export class MostVisitSite extends Element {
  most_visits = [];
  constructor() {
    super();
    this.root = document.querySelector('div.mostvisit');
    this.title = this.root.querySelector('.device-content-title');
    this.holder = this.root.querySelector('.device-content-holder');
    this.title.textContent = GetStringWithKey('IDS_NEW_TAB_MOST_VISITED'); //'Most Visited Sites';

    addEventListener('Event_GetMostVisit', e => this.EventHandlerGetMostVisit(e));
    addEventListener('EventDeviceConfigChanged_FocusOutLine', (e) => {
      console.log('[RecommendSites] EventDeviceConfigChanged_FocusOutLine');
      const useOutline = device_config.focus_outline === true;
      this.holder.querySelectorAll('.device-content-img-holder, .device-content-delete-btn').forEach(holder => {
        holder.classList.toggle('focus-outline', useOutline);
      });
    });
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_MOSTVISIT, 'Event_GetMostVisit', { max: 5 });
  }

  RequestApi() {
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_MOSTVISIT, 'Event_GetMostVisit', { max: 5 });
  }

  RequestDeleteMostVisitItem(hash) {
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_DELETE_MOSTVISIT_ITEM, '', { url_hash: hash });
    // This code is for released browser versions before below patch was applied.
    // https://wall.lge.com/c/app/com.webos.app.crow/+/536924
    if (GetBrowserVersion() == 108)
      DeviceAPI_Request(API_TYPE_CROW, 'DleteMostVisitItem', '', { url_hash: hash });

    DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_MOSTVISIT, 'Event_GetMostVisit', { max: 5 });
    ShowToast(GetStringWithKey('IDS_APPROVED_SITES_DELETE_TOAST_MESSAGE'));
  }

  EventHandlerGetMostVisit(e) {
    console.log('== EventHandlerGetMostVisit ==', e.detail.result);
    // move focus when rightmost element is removed
    if (device_config.is_focus_navigation_supported && e.detail.result.length < this.holder.children.length &&
        this.holder.children[this.holder.children.length - 1].contains(document.activeElement)) {
      document.querySelector("[tabindex='1']").focus();
    }

    while (this.holder.firstChild) {
      this.holder.removeChild(this.holder.firstChild);
    }
    this.most_visits = [];
    const hasData = e.detail?.result?.length > 0;
    this.root.classList.toggle('hidden', !hasData);
    if (hasData) {
      for (let [index, data] of e.detail.result.entries()) {
        let mostvisit = new MostVisit(data, this, index);
        this.most_visits.push(mostvisit);
        this.holder.appendChild(mostvisit.CreateElement());
      }
    }
  }
}

export class MostVisit extends Element {
  constructor(data, delegate, index) {
    super();
    this.data = data;
    this.delegate = delegate;
    this.index = index;
    // console.log(this.ToString());
    this.container_element = undefined;
    this.img_holder_element = undefined;
    this.img_element = undefined;
    this.title_element = undefined;
    this.image_load_fail = false;
  }

  // method
  CreateElement() {
    const clone = mostVisitTemplate.content.cloneNode(true);
    this.container_element = clone.querySelector('.device-content-container');
    this.img_holder_element = clone.querySelector('.device-content-img-holder');
    this.img_element = clone.querySelector('.device-content-img');
    this.title_element = clone.querySelector('.device-content-item-title');
    this.button_element = clone.querySelector('.device-content-delete-btn');

    this.title_element.textContent = this.data.title === "" ? this.data.url : this.data.title;
    let aria = GetStringWithKey('IDS_NEW_TAB_MOST_VISITED') + ", " + GetStringWithKey('IDS_WEBUI_DELETE_SELECTED_ITEMS');
    this.button_element.ariaLabel = aria;
    // add title for accessbility for v79
    this.button_element.setAttribute('title', aria);

    this.container_element.setAttribute("aria-label",
      `${GetStringWithKey("IDS_NEW_TAB_MOST_VISITED")} ${this.title_element.textContent}`);

    let loadStep = 0;
    const imageErrorHandler = () => {
      loadStep++;
      if (loadStep === 1) {
        console.log('[MostVisit] Local image(favicon) load error. Trying web favicon:', this.img_element.src);
        this.img_element.src = `https://s2.googleusercontent.com/s2/favicons?sz=128&domain_url=${this.data.url}`;
      } else if (loadStep === 2) {
        console.log('[MostVisit] Web Favicon load error. Trying default image:', this.img_element.src);
        this.img_element.src = './res/img/empty.png';
      } else {
        console.log('[MostVisit] Default image load error. Giving up.');
        this.img_element.removeEventListener('error', imageErrorHandler);
      }
    };
    this.img_element.addEventListener('error', imageErrorHandler);
    this.img_element.addEventListener('load', () => {
      this.img_element.removeEventListener('error', imageErrorHandler);
    }, { once: true });
    this.img_element.src = 'file:///' + this.data.favicon_path;

    // event lisener
    this.container_element.addEventListener('click', (e) => {
      e.stopPropagation();

      if (GetBrowserVersion() >= 132) {
        const params = { logtype: NORMAL_LOG_TYPE_PORTAL_CONTENT,
          menu_name: 'mostvisit', location: this.index, url: this.data.url,
          title: encodeURI(this.data.title), partner: 'user' };
        console.log('[MostVisit] Clicked normallog item params : ', params);
        DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '', params);
      }

      DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_OPEN_URL, '', { url: this.data.url, target: '_self' });
    });

    this.container_element.addEventListener('keydown', (e) => {
      if (e.key === "ArrowUp" &&
          document.querySelector('.header').style.display === 'block') {
        document.querySelector('.search-textfield').focus();
        document.querySelector('.article-item').blur();
      } else if (e.key === "ArrowRight" &&
          document.activeElement === this.container_element) {
        this.button_element.tabIndex = 1;
        this.button_element.classList.add("hover");
        this.container_element.classList.add("hover");
      }
    });

    this.container_element.addEventListener('focus', () => {
      this.container_element.setAttribute("aria-label",
        `${GetStringWithKey("IDS_NEW_TAB_MOST_VISITED")} ${this.title_element.textContent}`);
    });
    this.button_element.addEventListener('focus', () => {
      this.button_element.tabIndex = -1;
    });
    this.button_element.addEventListener("blur", () => {
      this.button_element.classList.remove("hover");
      this.container_element.classList.remove("hover");
    });
    this.button_element.addEventListener('keydown', (e) => {
      if (e.key === "ArrowLeft" &&
          document.activeElement === this.button_element) {
        this.container_element.focus();
      }
    });

    this.button_element.addEventListener('click', (e) => {
      e.stopPropagation();
      console.log('this.data.url_hash : ', this.data.url_hash);
      this.delegate.RequestDeleteMostVisitItem(this.data.url_hash);
    });

    return this.container_element;
  }

  ToString() {
    return JSON.stringify(this.data);
  }
}

