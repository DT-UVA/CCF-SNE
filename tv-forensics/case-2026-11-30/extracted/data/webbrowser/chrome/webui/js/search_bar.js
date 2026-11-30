import { Element } from './element.js';

export class SearchBar extends Element {
  KEY_SEARCH_KEYWORD = 'search_keyword';
  keywords = [];

  keyword_container_visible; // boolean

  // elements
  search_textfield;
  keyword_container;

  search_engine_url = 'https://www.google.com/search?q=__keyword__';
  search_engine_name = '';
  search_engine_favicon = '';
  search_engine_placeholder = '';

  constructor() {
    super();
    this.enable = false;
    if (localStorage.search_keyword == undefined) {
      // set default keywords
      // this.setLocalStorageData(['aa', 'bb', 'cccc']);
      this.insertKeyword('LG');
    } else {
      this.keywords = this.getLocalStorageData();
      console.log('keywords ', this.keywords);
    }
    this.keyword_container_visible = false;
    this.search_engine_icon = document.querySelector('.search-engine-icon');
    this.search_icon = document.querySelector('.search-icon');
    this.keyword_container = document.querySelector('.keyword-container');

    this.search_textfield = document.querySelector('input.search-textfield');
    this.search_textfield.addEventListener('click', this.onHandleClickEvent);
    this.search_textfield.addEventListener('keypress', (e) => {
      e.stopPropagation();
      if (e.key != 'Enter')
        return;

      this.doSearchKeywordEvent();
    });
    this.search_textfield.addEventListener('keydown', (e) => {
      e.stopPropagation();

      if (e.key === 'ArrowDown' && GetFocusableElementInContent()) {
        e.preventDefault();
        GetFocusableElementInContent().focus();
      }
    });

    this.search_icon.addEventListener('click', (e) => {
      e.stopPropagation();
      this.doSearchKeywordEvent();
    });

    addEventListener('Event_SearchKeywordAccepted', (e) => {
      this.insertKeyword(e.detail.search_keyword);
    });
    addEventListener('Event_' + API_CMD_GET_SEARCH_ENGINE, e => this.HandlerGetSearchEngine(e));
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_GET_SEARCH_ENGINE, 'Event_' + API_CMD_GET_SEARCH_ENGINE, {});
  }

  HandlerGetSearchEngine(e) {
    console.log("HandlerGetSearchEngine ", e.detail);
    if (e.detail.search_engine_url == undefined ||
      e.detail.search_engine_url === "") {
      document.querySelector('.header').style.display = 'none';
      return;
    }

    this.enable = true;
    this.search_engine_url = e.detail.search_engine_url;
    this.search_engine_name = e.detail.search_engine_name;
    this.search_engine_favicon = e.detail.search_engine_favicon;
    this.search_engine_placeholder = e.detail.search_engine_placeholder;
    this.search_engine_icon.setAttribute('src', this.search_engine_favicon);
    this.search_textfield.setAttribute('placeholder', this.search_engine_placeholder);

    document.querySelector('.header').style.display = 'block';
  }

  // onHandleKeyPressEvent
  doSearchKeywordEvent() {
    let keyword = this.search_textfield.value;
    if (keyword != undefined && keyword.trim().length != 0)
      this.insertKeyword(this.search_textfield.value);
    this.search_textfield.value = '';
    this.hideKeywordList();

    DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '',
        { logtype: NORMAL_LOG_TYPE_SEARCH_ENGINE,
          name: encodeURI(this.search_engine_name) });

    DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_OPEN_URL, '',
      { url: this.search_engine_url.replace('__keyword__', encodeURIComponent(keyword)), target: '_self' });
  }

  // click event listener
  onHandleClickEvent = e => {
    e.stopPropagation();
    if (this.keyword_container_visible === false)
      this.showKeywordList();
    else
      this.hideKeywordList();
  }

  showKeywordList() {
    console.log('showKeywordList keywords ', this.keywords);
    if (this.keywords.length == 0) {
      this.keyword_container.style.cssText = "display: none";
      return;
    }

    for (const [idx, keyword] of this.keywords.entries()) {
      console.log(idx, keyword);
      this.keyword_container.appendChild(this.createElement(keyword));
      if (idx == 4)
        break;
    }

    this.keyword_container.style.cssText = "display: block; padding-left: 0px";
    this.keyword_container_visible = true;
  }

  createElement(keyword) {
    console.log(keyword);
    let li = super.createElementWithAttributes('li', { class: 'horizontal-layout' });
    let a = super.createElementWithAttributes('a', {/*href: 'https://www.google.com/search?q=' + keyword, target: '_self'*/ });
    a.textContent = keyword;
    a.addEventListener('click', (e) => {
      e.stopPropagation();

      DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '',
          { logtype: NORMAL_LOG_TYPE_SEARCH_ENGINE,
            name: encodeURI(this.search_engine_name) });

      DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_OPEN_URL, '',
        // {url:'https://www.google.com/search?q=' + a.textContent, target:'_self'});
        { url: this.search_engine_url.replace('__keyword__', encodeURIComponent(a.textContent)), target: '_self' });
    });

    let del = super.createElementWithAttributes('div', { class: 'keyword-delete-btn keyword-delete', keyword: keyword });
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      this.deleteKeyword(del.getAttribute('keyword'));
      this.hideKeywordList();
      this.showKeywordList();
    });
    li.appendChild(a);
    li.appendChild(del);
    return li;
  }

  hideKeywordList() {
    while (this.keyword_container.lastElementChild) {
      this.keyword_container.removeChild(this.keyword_container.lastElementChild);
    }
    this.keyword_container.style.display = "none";
    this.keyword_container_visible = false;
  }

  insertKeyword(keyword) {
    if (this.keywords.find(item => item === keyword) != undefined)
      return;

    this.keywords.unshift(keyword);
    this.setLocalStorageData(this.keywords);
  }

  deleteKeyword(keyword) {
    this.keywords = this.keywords.filter(item => item !== keyword);
    this.setLocalStorageData(this.keywords);
  }

  /**
   * 
   * @returns array
   */
  getLocalStorageData() {
    return JSON.parse(localStorage.getItem(this.KEY_SEARCH_KEYWORD));
  }

  /**
   * 
   */
  setLocalStorageData(arr) {
    localStorage.setItem(this.KEY_SEARCH_KEYWORD, JSON.stringify(arr));
  }
}
