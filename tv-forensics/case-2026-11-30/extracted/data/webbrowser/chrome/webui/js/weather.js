export class Weather {
  static WEATHER_ICON_MAP = {
    'cloudy.png': [6, 7, 8, 38],
    'cloudy_with_snow.png': [19, 20, 22, 23, 25, 43, 44],
    'cold.png': [24, 31],
    'fair_day.png': [1, 2],
    'fair_night.png': [33, 34],
    'foggy.png': [5, 11, 37],
    'hot.png': [30],
    'partial_cloudy_day.png': [3, 4],
    'partial_cloudy_night.png': [35, 36],
    'rainy.png': [12, 13, 14, 18, 26, 39, 40],
    'snow_rain.png': [29],
    'snow_to_clear.png': [21],
    'thunderstorm.png': [15, 16, 17, 41, 42],
    'windy.png': [32],
  };

  current_api_url = "https://api.accuweather.com/currentconditions/v1/";
  forecast_api_url = "https://api.accuweather.com/forecasts/v1/daily/1day/";
  location_api_url_for_ip = "https://api.accuweather.com/locations/v1/cities/ipaddress?q=";
  location_api_url = "https://api.accuweather.com/locations/v1/";
  locale_id = undefined;
  ip_address = undefined;
  param_api_key = ".json?apikey=50357d15aa164dcfbbb392d970d55905";
  param_api_key_for_ip = "&apikey=50357d15aa164dcfbbb392d970d55905";
  param_details = "&details="; // false(location, forecast), true(current)
  param_language = '&language=' + device_config.language;
  location_base = 'ip'; // settings or ip
  use_fahrenheit = false;
  accuweatherLink = '';
  partner_lg = '?partner=web_lg_webos_adc';
  container = document.querySelector('#weather-icon');
  // webos-release 6.0 이하에서는 appId가 "com.webos.app.weatherlocation"
  legacy_weather_app_id_threshold = 6.0;
  weather_app_id = "com.webos.app.home";

  /**
   * Weather 클래스의 생성자.
   */
  constructor() {
    console.log("load Weather");
    this._queryDOMElements();

    addEventListener('EventDeviceConfigChanged_Background', (e) => {
      console.log('[weather.js] EventDeviceConfigChanged_Background received, new value: ', device_config.background);
      console.log("[weather.js] click refresh button, call _fetchData");
      this._fetchData();
    });

    addEventListener('EventLunaGetAppInfoWeatherlocation', (e) => {
      console.log('[weather.js] EventLunaGetAppInfoWeatherlocation received, result: ', e.detail.result);
      if (e.detail.result.returnValue == false) {
        this.settingsBtn.style.display = 'none';
      }
    });
    DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_APP_INFO, 'EventLunaGetAppInfoWeatherlocation', { id: "com.webos.app.weatherlocation" });

    // 1. 캐시가 있으면 즉시 화면 렌더링 (Stale-While-Revalidate)
    this._renderCachedDataIfAvailable();

    // 2. 백그라운드에서 데이터 갱신 진행
    this._fetchData();
  }

  /**
   * 캐시된 데이터가 존재하고 기본 유효성을 만족하면 즉시 화면에 렌더링.
   * 만료/언어변경/위치변경 검증은 _fetchData의 ShouldFetchNewData에서 수행됨.
   */
  _renderCachedDataIfAvailable() {
    const cachedData = this.LoadFromLocalStorage();
    if (!cachedData || !cachedData.current || !cachedData.forecast || !cachedData.location) {
      console.log("[Weather] No valid cache to render immediately.");
      return;
    }
    console.log("[Weather] Rendering cached data immediately for fast.");
    // 캐시의 locale_id를 임시로 설정하여 ShouldFetchNewData가 의도대로 동작하도록 함
    this.locale_id = cachedData.locale_id;
    this.UpdateView(cachedData, "success");
  }

  /**
   * 데이터 로딩을 총괄하는 단일 지휘자(Conductor) 메서드.
   * 실행 순서: 서버 환경 설정 -> 캐시 확인 -> 설정 위치 -> IP 위치
   */
  async _fetchData() {
    // 0. 서버 환경 설정 (가장 먼저 실행되어야 할 필수 단계)
    await this._getSdxServerInfo();

    try {
      const osInfo = await this._getOSInfo();
      const webos_release = parseFloat(osInfo.webos_release);
      if (webos_release < this.legacy_weather_app_id_threshold) {
        this.weather_app_id = "com.webos.app.weatherlocation";
      } else {
        this.weather_app_id = "com.webos.app.home";
      }
      console.log(`[Weather] webos_release: ${webos_release}, weather_app_id: ${this.weather_app_id}`);
    } catch (error) {
      console.error("[Weather] Failed to get OS info, using default weather_app_id.", error);
      this.weather_app_id = "com.webos.app.home";
    }

    // 1. 위치 기반 결정 및 locationKey(locale_id) 선행 설정
    let locationKey = await this._getLocationKeyFromSettings();
    if (locationKey) {
      this.location_base = 'settings';
      this.locale_id = locationKey;
    } else {
      // 설정 키가 없으면 IP 기반으로 키를 가져오려고 시도
      // 이 시점에서는 아직 locationData가 필요 없으므로 키만 가져옴
      const ipLocationData = await this._getLocationDataFromIp();
      if (ipLocationData) {
        locationKey = ipLocationData.Key;
        this.location_base = 'ip';
        this.locale_id = locationKey;
      }
    }

    // 2. 캐시 유효성 재확인 (location_base와 locale_id가 확정된 후)
    //    - location 변경 또는 언어 변경 시 ShouldFetchNewData가 true 반환 → 새로 fetch
    //    - 캐시가 여전히 유효하면 화면은 이미 렌더링되어 있으므로 종료
    if (!this.ShouldFetchNewData()) {
      console.log("[Weather] Cache is still valid after verification. Skip fetching.");
      return;
    }

    // 3. 캐시가 없거나 만료되었을 경우, 새로운 데이터 로딩 시작
    console.log("[Weather] Cache invalid or expired. Fetching new data...");
    try {
      // locationKey가 있어야 다음 단계 진행 가능
      if (!locationKey) {
        throw new Error("Could not determine location from settings or IP.");
      }

      // 위치 정보 획득에 성공한 경우, 상세 데이터 요청 및 API 호출
      const locationUrl = `${this.location_api_url}${locationKey}${this.param_api_key}${this.param_language}&details=false`;
      const locationData = await this.RequestLocationApi(locationUrl);

      if (locationData) {
          await this.RequestAccuweatherApis(locationKey, locationData);
      } else {
          throw new Error("Could not get location details from locationKey.");
      }

    } catch (error) {
      console.error("[Weather] Failed to fetch data in _fetchData:", error);
      this.UpdateView(null, "failed");
    }
  }

  /**
   * SDX 서버 정보를 가져와 현재 환경에 맞는 API URL을 설정
   * @returns {Promise<void>}
   */
  _getSdxServerInfo() {
    return new Promise((resolve) => {
      const handleSdxServerResponse = (e) => {
        console.log("[Weather] Received SDX server response:", e.detail.result);
        window.removeEventListener('EventLunaGetSDXServer', handleSdxServerResponse);

        if (e.detail.result.returnValue) {
          const serverIndex = e.detail.result.serverIndex;
          if (["DV", "ST", "QA"].some(env => serverIndex.includes(env))) {
            console.log("[Weather] Development server detected. Using dev API URLs.");
            this.current_api_url = "https://apidev.accuweather.com/currentconditions/v1/";
            this.forecast_api_url = "https://apidev.accuweather.com/forecasts/v1/daily/1day/";
            this.location_api_url_for_ip = "https://apidev.accuweather.com/locations/v1/cities/ipaddress?q=";
            this.location_api_url = "https://apidev.accuweather.com/locations/v1/";
          }
        }
        resolve();
      };
      window.addEventListener('EventLunaGetSDXServer', handleSdxServerResponse);
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_SDX_GET_SERVER, 'EventLunaGetSDXServer', {});

      if (device_config.soc == '') {
        console.log("[Weather] Simulating SDX server response (test mode).");
        window.dispatchEvent(new CustomEvent('EventLunaGetSDXServer', {
          detail: { result: { returnValue: true, serverIndex: "DV" }}
        }));
      }
    });
  }

  /**
   * webOS의 OS 정보를 가져옴
   * @returns {Promise<object>} OS 정보 객체.
   */
  _getOSInfo() {
    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        reject(new Error("OS info request timed out"));
      }, 3000);

      addEventListener('Event_GetOSInfo_Weather', (e) => {
        clearTimeout(timeoutId);
        if (e.detail.result && e.detail.result.returnValue !== false) {
          console.log('[Weather] Received Event_GetOSInfo_Weather:', e.detail.result);
          resolve(e.detail.result);
        } else {
          reject(new Error("Failed to get OS info from event"));
        }
      }, { once: true });
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_OS_INFO_QUERY, 'Event_GetOSInfo_Weather', {});

      if (device_config.soc == '') {
        console.log("[Weather] Simulating OS info response (test mode).");
        window.dispatchEvent(new CustomEvent('Event_GetOSInfo_Weather', {
          detail: { result: { returnValue: true, webos_release: "11.2" }}
        }));
      }
    });
  }

  /**
   * 날씨 시스템 설정 앱에서 저장된 위치의 LocationKey를 가져옴
   * @returns {Promise<string|null>} 성공 시 LocationKey 문자열, 실패 또는 설정 없음 시 null.
   */
  _getLocationKeyFromSettings() {
    return new Promise((resolve) => {
      const handleSettingsResponse = (e) => {
        console.log("[Weather] Received app property response for locationKey fetch:", e.detail.result);
        window.removeEventListener('EventLunaGetAppProperty_ForCache', handleSettingsResponse);
        if (e.detail.result.returnValue && e.detail.result.location?.locationKey) {
          resolve(e.detail.result.location.locationKey);
        } else {
          resolve(null);
        }
      };
      window.addEventListener('EventLunaGetAppProperty_ForCache', handleSettingsResponse);
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_PREFERENCES_GET_APP_PROPERTY, 'EventLunaGetAppProperty_ForCache', {
        appId: this.weather_app_id,
        key: "location"
      });

      if (device_config.soc == '') {
        console.log("[Weather] Simulating app property response for locationKey fetch (test mode).");
        window.dispatchEvent(new CustomEvent('EventLunaGetAppProperty_ForCache', {
          detail: { result: { returnValue: false }}
        }));
      }
    });
  }

  /**
   * 기기의 IP 주소를 기반으로 AccuWeather에서 위치 데이터를 가져옴
   * @returns {Promise<object|null>} 성공 시 위치 데이터 객체, 실패 시 null.
   */
  _getLocationDataFromIp() {
    return new Promise((resolve) => {
      const handleConnectionStatusResponse = async (e) => {
        console.log("[Weather] Received connection status response for IP location fetch:", e.detail.result);
        window.removeEventListener('EventLunaGetConnectionStatus_ForKey', handleConnectionStatusResponse);

        try {
          if (e.detail.result.returnValue) {
            const ipAddress = e.detail.result.wired?.ipAddress || e.detail.result.wifi?.ipAddress;
            if (ipAddress) {
              this.ip_address = ipAddress;
              const locationUrl = `${this.location_api_url_for_ip}${ipAddress}${this.param_api_key_for_ip}${this.param_language}&details=false`;
              const locationData = await this.RequestLocationApi(locationUrl);
              resolve(locationData);
            } else {
              resolve(null);
            }
          } else {
            resolve(null);
          }
        } catch (error) {
          console.error("[Weather] Failed to get location data from IP:", error);
          resolve(null);
        }
      };

      window.addEventListener('EventLunaGetConnectionStatus_ForKey', handleConnectionStatusResponse);
      DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_CM_GET_STATUS, 'EventLunaGetConnectionStatus_ForKey', {});
      
      if (device_config.soc == '') {
        console.log("[Weather] Simulating connection status response for IP location fetch (test mode).");
        window.dispatchEvent(new CustomEvent('EventLunaGetConnectionStatus_ForKey', {
          detail: { result: { returnValue: true, wired: { ipAddress: "192.168.1.10" }, wifi: { ipAddress: "192.168.1.11"}}}
        }));
      }
    });
  }

  /**
   * UI에 필요한 모든 DOM 요소를 조회하여 멤버 변수에 할당
   */
  _queryDOMElements() {
    this.connectedLayout = this.container.querySelector('.weather-connected');
    this.disconnectedLayout = this.container.querySelector('.weather-disconnected');
    this.settingsBtn = this.container.querySelector('.weather-settings-btn');
    this.locationTimeText = this.container.querySelector('.weather-location-time-text');
    this.headlineContainer = this.container.querySelector('.weather-headline-container');
    this.headlineSpan = this.container.querySelector('.weather-headline-normal-text');
    this.headlineMarquee = this.container.querySelector('.weather-headline-marquee');
    this.currentIcon = this.container.querySelector('.weather-current-icon');
    this.currentTemp = this.container.querySelector('.weather-current-temp-text');
    this.highLowTempText = this.container.querySelector('.weather-high-low-temp-text');
    this.viewMoreBtn = this.container.querySelector('.weather-view-more-btn');
    this.refreshBtn = this.container.querySelector('.weather-refresh-btn');
    this.refreshText = this.container.querySelector('.weather-refresh-text');

    // set ARIA labels and localized text
    let aria = GetStringWithKey('IDS_PORTAL_WEATHER') + ", " + GetStringWithKey("IDS_SETTINGS_TITLE_CROW");
    this.settingsBtn.ariaLabel = aria;
    // add title for accessbility for v79
    this.settingsBtn.setAttribute('title', aria);

    aria = GetStringWithKey('IDS_PORTAL_WEATHER') + ", " + GetStringWithKey('IDS_PORTAL_VIEWMORE');
    this.viewMoreBtn.ariaLabel = aria;
    this.viewMoreBtn.textContent = GetStringWithKey('IDS_PORTAL_VIEWMORE');

    aria = GetStringWithKey('IDS_PORTAL_WEATHER') + ", " + GetStringWithKey('IDS_ACCNAME_RELOAD');
    this.refreshBtn.ariaLabel = aria;
    this.refreshText.setAttribute('title', aria);

    // listeners
    this.settingsBtn.addEventListener('click', this._handleSettingsClick.bind(this));
    this.refreshBtn.addEventListener('click', this._handleRefreshClick.bind(this));
    this.container.addEventListener('click', this._handleContainerClick.bind(this));
    this.viewMoreBtn.addEventListener('click', this._handleContainerClick.bind(this));
  }

  /**
   * 설정 버튼 클릭 이벤트를 처리
   * @param {MouseEvent} e
   */
  _handleSettingsClick(e) {
    console.log("[weather.js] click settings button");
    e.stopPropagation();
    e.preventDefault();
    this.settingsBtn.blur();

    const param = { id: "com.webos.app.weatherlocation" };
    DeviceAPI_Request(API_TYPE_LUNA, API_CMD_LUNA_AM_LAUNCH, 'Event_ClickWeatherSettings', param);
    window.dispatchEvent(new CustomEvent("Event_ClickWeatherSettings", { detail: { message: 'Event_ClickWeatherSettings' } }));
  }

  /**
   * 새로고침 버튼 클릭 이벤트를 처리
   * @param {MouseEvent} e
   */
  _handleRefreshClick(e) {
    console.log("[weather.js] click refresh button");
    e.stopPropagation();
    e.preventDefault();

    
    this.refreshBtn.addEventListener('animationend', () => {
      this.refreshBtn.classList.remove('refresh-animation');
    }, { once: true });
    this.refreshBtn.classList.add('refresh-animation');


    // 기존 캐시된 데이터 삭제
    localStorage.removeItem('weatherData');
    this.locale_id = undefined;
    this.ip_address = undefined;

    console.log("[weather.js] click refresh button, call _fetchData");
    this._fetchData();
  }

  /**
   * 날씨 컨테이너 전체 클릭 이벤트를 처리
   * @param {MouseEvent} e
   */
  _handleContainerClick(e) {
    console.log("[weather.js] click weather container");
    if (e.target.closest('button')) {
      this.viewMoreBtn.blur();
    }
    
    if (this.accuweatherLink === '') {
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    e.preventDefault();
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_SEND_NORMAL_LOG, '',
        { logtype: NORMAL_LOG_TYPE_PORTAL_CONTENT,
          menu_name: 'weather', location: 0, url: this.accuweatherLink,
          title: encodeURI(this.locationTimeText.textContent),
          partner: 'accuweather' });
    DeviceAPI_Request(API_TYPE_CROW, API_CMD_DO_OPEN_URL, '', { url: this.accuweatherLink, target:'_self' });
    window.dispatchEvent(new CustomEvent("Event_ClickWeatherContainer", { detail: { message: 'Event_ClickWeatherContainer' } }));
  }

  /**
   * 온도 단위를 화씨로 사용할지 여부를 설정합니다.
   * @param {boolean} fahrenheit - 화씨 사용 여부.
   */
  SetFahrenheit(fahrenheit) {
    this.use_fahrenheit = fahrenheit;
  }

  /**
   * 현재 상태에 따라 API 요청에 필요한 URL들을 생성
   * @returns {{locationUrl: string, currentWeatherUrl: string, forecastWeatherUrl: string} | null}
   */
  _buildApiUrls(locationKey) {
    const details = `&details=false`;
    const lang = this.param_language;
    const apiKey = this.param_api_key;

    const currentWeatherUrl = `${this.current_api_url}${locationKey}${apiKey}${lang}&details=true`;
    const forecastWeatherUrl = `${this.forecast_api_url}${locationKey}${apiKey}${lang}${details}`;

    return { currentWeatherUrl, forecastWeatherUrl };
  }

  /**
   * AccuWeather의 현재 날씨 및 예보 API를 요청하고 결과를 처리
   * API 요청 실패 시, 기본 언어(en-GB)로 재시도하는 로직을 포함
   * @param {string} locationKey - 날씨를 조회할 위치의 고유 키.
   * @param {object} locationData - 위치 정보 데이터.
   * @param {number} [retry=0] - 재시도 횟수.
   */
  async RequestAccuweatherApis(locationKey, locationData, retry = 0) {
    // Promise.allSettled Polyfill 추가. chromium79에서 지원하지 않음.
    if (!Promise.allSettled) {
      Promise.allSettled = function(promises) {
        return Promise.all(
          promises.map(p => Promise.resolve(p).then(
            value => ({ status: 'fulfilled', value }),
            reason => ({ status: 'rejected', reason })
          ))
        );
      };
    }

    try {
      const { currentWeatherUrl, forecastWeatherUrl } = this._buildApiUrls(locationKey);

      const results = await Promise.allSettled([
        this.RequestCurrentApi(currentWeatherUrl),
        this.RequestForecastApi(forecastWeatherUrl)
      ]);

      const hasError = results.some(result => result.status === 'rejected');

      if (hasError) {
        results.forEach(result => {
          if (result.status === 'rejected') {
            console.error('API request failed:', result.reason);
          }
        });
        // 실패 시 재시도 로직 호출
        if (retry === 0) {
          console.log("[Weather] Retrying with default language 'en-GB'.");
          this.param_language = '&language=en-GB';
          await this.RequestAccuweatherApis(locationKey, locationData, retry + 1);
        } else {
          this.UpdateView(null, "failed");
        }
      } else {
        const [currentData, forecastData] = results.map(result => result.value);
        this.SaveToLocalStorage({ current: currentData, forecast: forecastData, location: locationData });
        this.UpdateView({ current: currentData, forecast: forecastData, location: locationData }, "success");
      }
    } catch (error) {
      console.error("Failed to fetch weather data:", error);
      // 예외 발생 시 재시도 로직 호출
      if (retry === 0) {
        console.log("[Weather] Retrying with default language 'en-GB' after exception.");
        this.param_language = '&language=en-GB';
        await this.RequestAccuweatherApis(locationKey, locationData, retry + 1);
      } else {
        this.UpdateView(null, "failed");
      }
    }
  }

  /**
   * 모든 API 요청을 처리하는 범용 헬퍼 함수.
   * @param {string} url - 요청할 URL
   * @param {string} apiName - 에러 로깅을 위한 API 이름
   * @returns {Promise<any>} - 성공 시 JSON 데이터
   * @throws {Error} - 실패 시 에러
   */
  async _requestApi(url, apiName) {
    console.log(`Requesting ${apiName} API with URL: ${url}`);
    try {
      const response = await fetch(url);
      const json = await response.json();

      if (json.Message && json.Message.includes("Language invalid")) {
        throw new Error(`Language invalid in ${apiName}`);
      }

      if (!response.ok || json.Code === "Unauthorized") {
        throw new Error(`API request failed for ${apiName}: ${json.Message || response.statusText}`);
      }

      return json;
    } catch (error) {
      console.error(`Error during ${apiName} request:`, error);
      throw error;
    }
  }

  /**
   * 현재 날씨 API를 요청하는 래퍼 함수.
   * @param {string} url - 요청할 URL.
   * @returns {Promise<any>} API 응답 데이터.
   */
  async RequestCurrentApi(url) {
    const json = await this._requestApi(url, 'CurrentWeather');
    return json[0];
  }

  /**
   * 날씨 예보 API를 요청하는 래퍼 함수.
   * @param {string} url - 요청할 URL.
   * @returns {Promise<any>} API 응답 데이터.
   */
  async RequestForecastApi(url) {
    return this._requestApi(url, 'ForecastWeather');
  }

  /**
   * 위치 정보 API를 요청하는 래퍼 함수.
   * @param {string} url - 요청할 URL.
   * @returns {Promise<any>} API 응답 데이터.
   */
  async RequestLocationApi(url) {
    return this._requestApi(url, 'Location');
  }

  /**
   * 온도를 형식에 맞게 변환. (섭씨/화씨)
   * @param {number} value - 온도 값.
   * @returns {string} 형식화된 온도 문자열 (예: "25°C").
   */
  FormatTemperature(value) {
    if (this.use_fahrenheit) {
      if (value < 0) {
        return `\u200E-${Math.abs(value)}°F`;
      } else {
        return `\u200E${value}°F`;
      }
    } else {
      if (value < 0) {
        return `\u200E-${Math.abs(value)}°C`;
      } else {
        return `\u200E${value}°C`;
      }
    }
  }

  /**
   * 위치 데이터로부터 지역명과 현재 시간을 조합하여 텍스트를 생성
   * @param {object} data - 위치 데이터 객체.
   * @returns {string} 형식화된 위치 및 시간 문자열 (예: "SEOUL, 14:30 KST").
   */
  GetLocationTimeText(data) {
    const currentTime = new Date();
    const timeZone = data.TimeZone;
    let gmtOffset = timeZone.GmtOffset;
    if (data.IsDaylightSaving) {
      gmtOffset += 1;
    }
    const localTime = new Date(currentTime.getTime() + gmtOffset * 60 * 60 * 1000);
    let hours = localTime.getUTCHours();
    let minutes = localTime.getUTCMinutes();
    let formattedHours = hours.toString().padStart(2, '0');
    let formattedMinutes = minutes.toString().padStart(2, '0');

    let name = data.AdministrativeArea.LocalizedName;
    if (name === '')
      name = data.Country.LocalizedName;
    name = name.toUpperCase();
    return `${name}, ${formattedHours}:${formattedMinutes} ${timeZone.Code}`;
  }

  /**
   * API 요청에 사용할 언어를 변경
   * @param {string} language - 변경할 언어 코드 (예: "en-GB").
   */
  ChangeLanguage(language) {
    this.param_language = '&language=' + language;
  }

  /**
   * API 응답 상태에 따라 날씨 정보를 UI에 업데이트하거나 에러 화면을 표시
   * @param {object|null} data - 날씨 데이터 또는 null.
   * @param {string} status - 데이터 상태 ("success" 또는 "failed").
   */
  UpdateView(data, status) {
    if (status === "failed") {
      this.connectedLayout.style.display = 'none';
      this.disconnectedLayout.style.display = 'flex';
      this.SetAriaLabel(this.refreshText.textContent);
    } else { // status === "success"
      this.connectedLayout.style.display = 'flex';
      this.disconnectedLayout.style.display = 'none';

      try {
        const iconCode = data.current.WeatherIcon;
        let iconFilename;
        for (const filename in Weather.WEATHER_ICON_MAP) {
          if (Weather.WEATHER_ICON_MAP[filename].includes(iconCode)) {
            iconFilename = filename;
            break;
          }
        }
        this.currentIcon.src = `./res/img/${iconFilename}`;
        this.currentIcon.onload = () => {
          this.currentIcon.style.display = 'block';
        };
        this.currentIcon.onerror = () => {
          this.currentIcon.style.display = 'none';
        };
      } catch (e) {
        console.log("Weather data(image) error in update view", e);
        this.currentIcon.style.display = 'none';
      }

      try {
        if (this.use_fahrenheit) {
          this.currentTemp.textContent = this.FormatTemperature(data.current.Temperature.Imperial.Value);
          this.highLowTempText.innerHTML = this.FormatTemperature(data.current.TemperatureSummary.Past24HourRange.Maximum.Imperial.Value)
              + '&nbsp;&nbsp;&nbsp;|&nbsp;&nbsp;&nbsp;' + this.FormatTemperature(data.current.TemperatureSummary.Past24HourRange.Minimum.Imperial.Value);
        } else {
          this.currentTemp.textContent = this.FormatTemperature(data.current.Temperature.Metric.Value);
          this.highLowTempText.innerHTML = this.FormatTemperature(data.current.TemperatureSummary.Past24HourRange.Maximum.Metric.Value)
              + '&nbsp;&nbsp;&nbsp;|&nbsp;&nbsp;&nbsp;' + this.FormatTemperature(data.current.TemperatureSummary.Past24HourRange.Minimum.Metric.Value);
        }
        this.locationTimeText.textContent = this.GetLocationTimeText(data.location);
        this.headlineSpan.textContent = data.forecast.Headline.Text;
        this.headlineMarquee.textContent = data.forecast.Headline.Text;
      } catch (e) {
        console.log("Weather data(text) error in update view");
      }
      this.SetupDynamicAlignmentForHeadlineText(this.headlineContainer);
      this.accuweatherLink = data.current.Link + this.partner_lg;
      this.SetAriaLabel(this.headlineSpan.textContent);
    }
  }

  /**
   * 날씨 데이터를 로컬 스토리지에 저장
   * @param {object} data - 저장할 날씨 데이터 (current, forecast, location).
   */
  SaveToLocalStorage(data) {
    const now = new Date().getTime();
    localStorage.setItem('weatherData', JSON.stringify({
      timestamp: now,
      current: data.current,
      forecast: data.forecast,
      location: data.location,
      locale_id: this.locale_id,
      language: this.param_language
    }));
  }

  /**
   * 로컬 스토리지에서 날씨 데이터를 로드
   * @returns {object|null} 저장된 데이터 또는 null.
   */
  LoadFromLocalStorage() {
    const data = localStorage.getItem('weatherData');
    return data ? JSON.parse(data) : null;
  }

  /**
   * 새로운 날씨 데이터를 가져와야 하는지 여부를 판단
   * (캐시 없음, 언어 변경, 위치 변경, 데이터 누락, 4시간 경과 시 true 반환)
   * @returns {boolean}
   */
  ShouldFetchNewData() {
    const data = this.LoadFromLocalStorage();
    if (!data) {
      // console.log("[weather.js] ShouldFetchNewData, no data");
      return true;
    }

    if (data.language !== this.param_language) {
      console.log("[weather.js] ShouldFetchNewData, language is not same");
      return true;
    }

    if (data.locale_id !== this.locale_id) {
      console.log("[weather.js] ShouldFetchNewData, locale id is not same");
      return true;
    }

    if (!data.current || !data.forecast || !data.location) {
      console.log("[weather.js] ShouldFetchNewData, one of data is missing");
      return true;
    }

    const now = new Date().getTime();
    const fourHours = 4 * 60 * 60 * 1000;
    if ((now - data.timestamp) > fourHours) {
      console.log("[weather.js] ShouldFetchNewData, four hours over");
      return true;
    }

    console.log("[weather.js] ShouldFetchNewData, don't need to fetch");
    return false;
  }

  /**
   * AudioGuidance ARIA 레이블을 설정
   * @param {string} [message=''] - 추가할 메시지.
   */
  SetAriaLabel(message = '') {
    let str = GetStringWithKey("IDS_PORTAL_WEATHER");
    if (message !== '') {
      str += ", " + message;
    }
    if (this.container)
      this.container.setAttribute('aria-label', str);
  }

  /**
   * 헤드라인 텍스트가 컨테이너를 넘어갈 경우, marquee 효과 적용을 위한 클래스 토글
   * @param {HTMLElement} container - 헤드라인 텍스트를 감싸는 컨테이너 요소.
   */
  SetupDynamicAlignmentForHeadlineText(container) {
    const span = container.querySelector('span');
    let hasOverflow = false;
    
    function checkTextAlignment() {
      const originalText = span.textContent;
      
      const tempSpan = document.createElement('span');
      tempSpan.style.cssText = `
        position: absolute;
        visibility: hidden;
        white-space: nowrap;
        font: ${window.getComputedStyle(span).font};
        padding: 0 10px;
        top: -9999px;
        left: -9999px;
      `;
      tempSpan.textContent = originalText;
      
      document.body.appendChild(tempSpan);
      const textWidth = tempSpan.offsetWidth;
      const containerWidth = container.clientWidth;
      document.body.removeChild(tempSpan);
      
      if (textWidth > containerWidth) {
        container.classList.add('overflow');
        hasOverflow = true;
      } else {
        container.classList.remove('overflow');
        hasOverflow = false;
      }
    }
    checkTextAlignment();
  }
}
