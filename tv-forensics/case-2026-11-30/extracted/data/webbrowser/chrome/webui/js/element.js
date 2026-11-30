
export class Element {
  createElementWithAttributes(element_name, attributes) {
    var element = document.createElement(element_name);
    for (var property in attributes)
      element.setAttribute(property, attributes[property]);
    return element;
  }

  updateAttributes(element, attributes) {
    for (var property in attributes) {
      element.setAttribute(property, attributes[property]);
    }
  }
}


export class Category extends Element {
  ARTICLE_MAX = 4;
  PORTRAIT_COLUMN_MAX = 3;
  articles = [];

  constructor(parent, category, str_key) {
    super();
    this.parent_ = parent;
    this.category_ = category;
    this.str_key_ = str_key;

    this.holder = super.createElementWithAttributes('div', { class: 'category-holder virtual-layout', id: category });
    this.line_tag = super.createElementWithAttributes('div', { class: 'category-line' });
    this.category_title = super.createElementWithAttributes('span', { class: 'category-title text-singleline' });
    this.items_holder = super.createElementWithAttributes('div', { class: 'articles-holder horizontal-layout' });
    this.holder.appendChild(this.line_tag);
    this.holder.appendChild(this.category_title);
    this.holder.appendChild(this.items_holder);

    addEventListener("resize", e => this.HandlerWindowResize(e));
  }

  HandlerWindowResize(e) {
    this.articles = Array.from(this.items_holder.children);
 
    if (window.innerWidth <= 1080) {
      // portrait
      let loop = this.articles.length % this.PORTRAIT_COLUMN_MAX;
      for (let i = 1; i <= loop; i++) {
        if (this.articles[this.articles.length - i] != undefined)
          this.articles[this.articles.length- i].style.cssText = "display: none";
      }
    } else {
      // landscape
      for (let i = 0; i < this.articles.length; i++) {
        this.articles[i].style.cssText = "display: block";
      }
    }
  }
}

export class Article extends Element {
  category_ = undefined;

  constructor(parent, category, str_key) {
    super();
    this.category_ = category;
    this.str_key_ = str_key;
    this.holder = super.createElementWithAttributes('div', { class: 'article-item virtual-layout', tabindex: 0 });
    this.img_holder = super.createElementWithAttributes('a', { class: 'article-img-holder', href: '#', tabindex: -1 });
    this.img_tag = super.createElementWithAttributes('img', { src: './res/img/empty.png', class: 'article-thumbnail' });
    this.article_tag = super.createElementWithAttributes('article');

    this.summary_tag = super.createElementWithAttributes('a', { class: 'article-summary text-multiline-2', href: '#', tabindex: -1, dir: 'auto' });

    this.info_tag = super.createElementWithAttributes('div', { class: 'article-info horizontal-layout' });
    this.provider_logo_tag = super.createElementWithAttributes('img', { class: 'provider-logo', height: '20px' });
    this.provider_tag = super.createElementWithAttributes('span', { class: 'text-singleline-ellipse provider-name' });
    this.date_tag = super.createElementWithAttributes('span', { class: 'article-date' });

    if (device_config.focus_outline == true) {
      this.holder.classList.add('focus-outline');
    } else {
      this.holder.classList.remove('focus-outline');
    }

    this.info_tag.appendChild(this.provider_logo_tag);
    this.info_tag.appendChild(this.provider_tag);
    this.info_tag.appendChild(this.date_tag);

    this.article_tag.appendChild(this.summary_tag);
    this.article_tag.appendChild(this.info_tag);

    this.img_holder.appendChild(this.img_tag);
    this.holder.appendChild(this.img_holder);
    this.holder.appendChild(this.article_tag);
    this.img_tag.addEventListener('error', (e) => {
      if (this.img_tag.getAttribute('src').indexOf('res/img/empty.png') == -1) {
        this.img_tag.setAttribute('src', './res/img/empty.png');
      }
    });
    parent.appendChild(this.holder);
    this.img_holder.addEventListener('click', (e) => {
      e.preventDefault();
    });
    this.summary_tag.addEventListener('click', (e) => {
      e.preventDefault();
    });

    addEventListener('EventDeviceConfigChanged_FocusOutLine', (e) => {
      console.log('[Article] EventDeviceConfigChanged_FocusOutLine');
      if (device_config.focus_outline == true) {
        this.holder.classList.add('focus-outline');
      } else {
        this.holder.classList.remove('focus-outline');
      }
    });
  }
}

export class VODArticle extends Element {
  category_ = undefined;

  constructor(parent, category, str_key) {
    super();
    this.category_ = category;
    this.str_key_ = str_key;
    this.holder = super.createElementWithAttributes('div', { class: 'article-item virtual-layout', tabindex: 0 });
    this.img_holder = super.createElementWithAttributes('a', { class: 'article-img-holder vod-img-holder', href: '#', tabindex: -1 });
    this.img_tag = super.createElementWithAttributes('img', { src: './res/img/empty.png', class: 'article-thumbnail' });
    this.provider_logo_tag = super.createElementWithAttributes('img', { class: 'vod-provider-logo' });
    this.article_tag = super.createElementWithAttributes('article');
    this.summary_tag = super.createElementWithAttributes('a', { class: 'vod-summary text-singleline-ellipse', href: '#', tabindex: -1, dir: 'auto' });

    if (device_config.focus_outline == true) {
      this.holder.classList.add('focus-outline');
    } else {
      this.holder.classList.remove('focus-outline');
    }

    this.article_tag.appendChild(this.summary_tag);

    this.img_holder.appendChild(this.img_tag);
    this.img_holder.appendChild(this.provider_logo_tag);
    this.holder.appendChild(this.img_holder);
    this.holder.appendChild(this.article_tag);
    this.img_tag.addEventListener('error', (e) => {
      if (this.img_tag.getAttribute('src').indexOf('res/img/empty.png') == -1) {
        this.img_tag.setAttribute('src', './res/img/empty.png');
      }
    });
    this.img_holder.addEventListener('click', (e) => {
      e.preventDefault();
    });
    this.summary_tag.addEventListener('click', (e) => {
      e.preventDefault();
    });

    addEventListener('EventDeviceConfigChanged_FocusOutLine', (e) => {
      console.log('[Article] EventDeviceConfigChanged_FocusOutLine');
      if (device_config.focus_outline == true) {
        this.holder.classList.add('focus-outline');
      } else {
        this.holder.classList.remove('focus-outline');
      }
    });
  }
}
