import { Element } from './element.js';

const recommendTemplate = document.getElementById('recommend-item-template');

export class RecommendSite extends Element {
  constructor() {
    super();
    this.root = document.querySelector('div.recommend');
    this.title = this.root.querySelector('.device-content-title');
    this.holder = this.root.querySelector('.device-content-holder');
    this.title.textContent = GetStringWithKey('IDS_NEW_TAB_RECOMMENDED_SITES');
    this.SetRecommendVisible(false);

    addEventListener('Event_GetRecommend', e => this.GetRecommendEventHandler(e));
    addEventListener('EventDeviceConfigChanged_FocusOutLine', (e) => {
      console.log('[RecommendSites] EventDeviceConfigChanged_FocusOutLine');
      const useOutline = device_config.focus_outline === true;
      this.holder.querySelectorAll('.device-content-img-holder').forEach(holder => {
        holder.classList.toggle('focus-outline', useOutline);
      });
    });
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_RECOMMEND, 'Event_GetRecommend', {});
  }

  RequestApi() {
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_RECOMMEND, 'Event_GetRecommend', {});
  }

  GetRecommendEventHandler(e) {
    const showSection = e.detail?.result?.length > 0 && e.detail.is_enable === true;
    this.SetRecommendVisible(showSection);
    if (showSection) {
      while (this.holder.firstChild) {
        this.holder.removeChild(this.holder.firstChild);
      }
      for (const [index, data] of e.detail.result.entries()) {
        this.holder.appendChild(new Recommend(data, index).CreateElement());
      }
    }
  }

  SetRecommendVisible(visible) {
    this.root.classList.toggle('hidden', !visible);
  }
}


export class Recommend extends Element {
  constructor(data, index) {
    super();
    this.data = data;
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
    const clone = recommendTemplate.content.cloneNode(true);
    this.container_element = clone.querySelector('.device-content-container');
    this.img_holder_element = clone.querySelector('.device-content-img-holder');
    this.img_element = clone.querySelector('.device-content-img');
    this.title_element = clone.querySelector('.device-content-item-title');
    this.title_element.textContent = this.data.title === "" ? this.data.url : this.data.title;
    if (device_config.focus_outline == false) {
      this.img_holder_element.classList.remove('focus-outline');
    }
    this.container_element.setAttribute("aria-label",
      `${GetStringWithKey("IDS_NEW_TAB_RECOMMENDED_SITES")} ${this.title_element.textContent}`);

    let loadStep = 0;
    const imageErrorHandler = () => {
      loadStep++;
      if (loadStep === 1) {
        console.log('[Recommend] Local image load error. Trying favicon:', this.img_element.src);
        this.img_element.src = this.data.favicon_url;
      } else if (loadStep === 2) {
        console.log('[Recommend] Favicon URL load error. Trying favicon:', this.img_element.src);
        this.img_element.src = `https://s2.googleusercontent.com/s2/favicons?sz=128&domain_url=${this.data.url}`;
      } else if (loadStep === 3) {
        console.log('[Recommend] Favicon load error. Trying default image:', this.img_element.src);
        this.img_element.src = './res/img/empty.png';
      } else {
        console.log('[Recommend] Default image load error. Giving up.');
        this.img_element.removeEventListener('error', imageErrorHandler);
      }
    };
    this.img_element.addEventListener('error', imageErrorHandler);
    this.img_element.addEventListener('load', () => {
      this.img_element.removeEventListener('error', imageErrorHandler);
    }, { once: true });
    this.img_element.src = 'file:///' + this.data.img_path;

    // event lisener
    this.container_element.addEventListener('click', (e) => {
      e.stopPropagation();
      const params = { logtype: NORMAL_LOG_TYPE_PORTAL_CONTENT,
        menu_name: 'recommend', location: this.index, url: this.data.url,
        title: encodeURI(this.data.title), partner: 'lgelectronics' };
      console.log('[Recommend] Clicked normallog item params : ', params);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '', params);
      DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_OPEN_URL, '', { url: this.data.url, target:'_self' });
    });
    return this.container_element;
  }

  ToString() {
    return JSON.stringify(this.data);
  }
}

