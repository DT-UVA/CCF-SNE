// ============================================
// Global Variables
// ============================================
let currentActiveSubmenu = null;
let settingsData = null;
let searchEngines = [];
let currentHomePage = 'New Tab';
let isEditingHomePage = false;

// Privacy menu globals
let siteFilterData = null;
let currentSiteFilterType = 'approved_addition';

// ============================================
// Menu Structure Definition
// ============================================
const menuStructure = {
  general: {
    title: 'General',
    items: [
      { 
        id: 'on-startup',
        type: 'button',
        text: 'On Startup',
      },
      { 
        id: 'search-engines',
        type: 'button',
        text: 'Search Engines',
        description: 'When you enter keywords in the Address bar, you can select the Search Engine to search.'
      },
      { 
        id: 'show-recommended',
        type: 'toggle-2depth',
        text: 'Show Recommended Sites',
        pref: 'recommended_sites_enabled',
        description: 'When you open a new tab, you can set whether to show Recommended Sites or not.'
      },
      { 
        id: 'always-show-addressbar',
        type: 'toggle-2depth',
        text: 'Always Show Address Bar',
        pref: 'lock_control_bar',
        description: 'You can always display Address Bar or Menu Bar area at the top.'
      }
    ]
  },
  personalization: {
    title: 'Personalization',
    items: [
      { 
        id: 'add-home-screen',
        type: 'button',
        text: 'Add shortcut to Home screen',
        description: 'Add a browser shortcut to the webOS Home screen.'
      },
      { 
        id: 'add-home-office',
        type: 'button',
        text: 'Add shortcut to Home Office',
        description: 'Add a browser shortcut to the webOS Home Office screen.'
      },
      { 
        id: 'mouse-speed',
        type: 'button',
        text: 'Mouse Speed',
        description: 'You can select a speed for your mouse.'
      }
    ]
  },
  privacy: {
    title: 'Privacy',
    items: [
      { 
        id: 'cookie-settings',
        type: 'toggle-2depth',
        text: 'Cookie settings',
        pref: 'enable_cookies',
        description: 'Allows the use and storage of website cookies.'
      },
      { 
        id: 'clear-browsing-data',
        type: 'button',
        text: 'Clear Browsing Data',
        description: "Cookies will be clear."
      },
      { 
        id: 'do-not-track',
        type: 'toggle-2depth',
        text: 'Do not track',
        pref: 'enable_do_not_track',
        description: 'Ask your website not to leave a history of your visits. Behavior may vary depending on website-specfic policies.'
      },
      { 
        id: 'site-filtering',
        type: 'toggle-2depth',
        text: 'Site Filtering',
        pref: 'site_filter_index',
        description: 'You can register websites to block or allow.'
      },
      { 
        id: 'popup-blocker',
        type: 'toggle-2depth',
        text: 'Popup Blocker',
        pref: 'popup_blocked',
        description: 'Block automatic pop-ups on websites.'
      }
    ]
  },
  advanced: {
    title: 'Advanced Settings',
    items: [
      { 
        id: 'adaptive-streaming',
        type: 'toggle-2depth',
        text: 'Adaptive Streaming using JavaScript',
        pref: 'enable_mse',
        description: 'Allow websites to use JavaScript for adaptive streaming.'
      },
      { 
        id: 'version-info',
        type: 'button',
        text: 'Version Information',
        description: 'View detailed version information about the browser.'
      }
    ]
  }
};

// ============================================
// Event Handlers
// ============================================
window.addEventListener('Event_GetSettings', (e) => {
  if (e.detail && e.detail.result) {
    settingsData = e.detail.result;
    updateUIWithSettings();
  }
});

window.addEventListener('Event_GetSearchEngines', (e) => {
  if (e.detail && e.detail.result) {
    searchEngines = e.detail.result.engines || [];
  }
});

// ============================================
// Initialize on DOM Load
// ============================================
window.addEventListener('DOMContentLoaded', function() {
  initializeMainMenu();
  renderSubMenus();
  requestSettingsData();
});

// ============================================
// Request Settings Data from C++
// ============================================
function requestSettingsData() {
  DeviceAPI_Request(
    API_TYPE_CROW,
    'GetSettings',
    'Event_GetSettings',
    {}
  );

  DeviceAPI_Request(
    API_TYPE_CROW,
    API_CMD_GET_SEARCH_ENGINE,
    'Event_GetSearchEngines',
    {}
  );
}

// ============================================
// Initialize Main Menu Event Listeners
// ============================================
function initializeMainMenu() {
  const mainMenuItems = document.querySelectorAll('#main-menu .menu-item');
  const subMenuContents = document.querySelectorAll('.sub-menu-content');
  
  mainMenuItems.forEach(item => {
    item.addEventListener('click', () => {
      // Remove active from all main menu items
      mainMenuItems.forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      
      // Show corresponding sub-menu
      const targetId = item.dataset.target + '-sub';
      subMenuContents.forEach(content => {
        if (content.id === targetId) {
          content.classList.remove('hidden');
        } else {
          content.classList.add('hidden');
        }
      });
      
      // Clear options column
      clearOptionsContent();
      currentActiveSubmenu = null;
    });
  });
}

// ============================================
// Render Sub Menus
// ============================================
function renderSubMenus() {  
  for (const [key, menuData] of Object.entries(menuStructure)) {
    const container = document.getElementById(`${key}-sub`);
    if (!container) {
      continue;
    }
    
    container.innerHTML = '';
    
    menuData.items.forEach(itemData => {
      if (itemData.type === 'toggle-2depth') {
        const toggleElem = create2depthToggle(itemData);
        container.appendChild(toggleElem);
      } else {
        const button = createSubmenuButton(itemData);
        container.appendChild(button);
      }
    });
  }
}

// ============================================
// Create Submenu Button
// ============================================
function createSubmenuButton(itemData) {
  const template = document.getElementById('template-submenu-item');
  const clone = template.content.cloneNode(true);
  const button = clone.querySelector('.submenu-item');
  
  button.textContent = itemData.text;
  button.dataset.itemId = itemData.id;
  button.dataset.itemType = itemData.type;
  
  button.addEventListener('click', () => {
    // Remove active from ALL submenu items
    const allItems = document.querySelectorAll('.submenu-item, .submenu-item-with-toggle');
    allItems.forEach(s => s.classList.remove('active'));
    
    button.classList.add('active');
    currentActiveSubmenu = itemData.id;
    renderOptions(itemData);
  });
  
  return clone;
}

// ============================================
// Create 2depth Toggle
// ============================================
function create2depthToggle(itemData) {
  const template = document.getElementById('template-submenu-item-with-toggle');
  const clone = template.content.cloneNode(true);
  
  const toggleDiv = clone.querySelector('.submenu-item-with-toggle');
  const label = clone.querySelector('.submenu-toggle-text');
  const checkbox = clone.querySelector('input[type="checkbox"]');
  
  label.textContent = itemData.text;
  checkbox.setAttribute('data-id', itemData.id);

  // Set initial value from settings
  if (settingsData && itemData.pref) {
    // Special handling for site_filter_index (0=OFF, 1=APPROVED, 2=BLOCKED)
    if (itemData.pref === 'site_filter_index') {
      checkbox.checked = (settingsData[itemData.pref] || 0) > 0;
    } else {
      checkbox.checked = settingsData[itemData.pref] || false;
    }
  }

  // Change handler for toggles
  const handledToggles = [
    'show-recommended', 'always-show-addressbar',
    'cookie-settings', 'do-not-track', 'site-filtering', 'popup-blocker',
    'adaptive-streaming'
  ];

  if (handledToggles.includes(itemData.id)) {
    if (itemData.pref) {
        // Special handling for site_filter_index
        if (itemData.pref === 'site_filter_index') {
            // OFF -> ON: Set to APPROVED(1) by default, then SetSiteFilterType will set correct value
            // ON -> OFF: Set to 0
            const newValue = checkbox.checked ? 1 : 0;
            DeviceAPI_Request('crow', 'SetSiteFilterType', '', { filter_type: newValue });
        } else {
            const newValue = checkbox.checked;
            saveSettingValue(itemData.pref, newValue);
        }
    }
  }
  
  // Click on toggle div to show description in 3depth
  toggleDiv.addEventListener('click', (e) => {
    if (e.target === checkbox || e.target.closest('.switch')) {
      return;
    }
    
    // Remove active from ALL submenu items
    const allItems = document.querySelectorAll('.submenu-item, .submenu-item-with-toggle');
    allItems.forEach(item => item.classList.remove('active'));
    
    toggleDiv.classList.add('active');
    currentActiveSubmenu = itemData.id;
    renderToggleDescription(itemData);
  });
  
  // Click on label also shows description
  label.addEventListener('click', (e) => {
    e.stopPropagation();
    
    const wasChecked = checkbox.checked;

    // Toggle the checkbox if clicking on label (not the switch itself)
    if (!e.target.closest('.switch')) {
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change'));
    }

    // Remove active from ALL submenu items
    const allItems = document.querySelectorAll('.submenu-item, .submenu-item-with-toggle');
    allItems.forEach(item => item.classList.remove('active'));
    
    toggleDiv.classList.add('active');
    currentActiveSubmenu = itemData.id;

    // Special handling for site-filtering
    if (itemData.id === 'site-filtering') {
      renderToggleDescription(itemData);
      // Only show overlay if turning ON (was false, now true)
      if (!wasChecked && checkbox.checked) {
        showSiteFilteringOverlay();
      } else if (wasChecked && !checkbox.checked) {
        // Turning OFF - just show description
        // Already called renderToggleDescription above
      } else if (checkbox.checked) {
        // Already ON - fetch and show in 3depth
        DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
      }
      return;
    }

    renderToggleDescription(itemData);
  });
  
  return clone;
}

// ============================================
// Render Toggle Description in 3depth
// ============================================
function renderToggleDescription(itemData) {
  const optionsContent = document.getElementById('options-content');
  optionsContent.innerHTML = '';
  
  if (itemData.description) {
    const description = document.createElement('p');
    description.textContent = itemData.description;
    description.style.color = '#808080';
    optionsContent.appendChild(description);
  }
}

// ============================================
// Render Options in Right Column
// ============================================
function renderOptions(itemData) {
  const optionsContent = document.getElementById('options-content');
  optionsContent.innerHTML = '';
  
  if (itemData.description) {
    const description = document.createElement('p');
    description.textContent = itemData.description;
    description.style.marginBottom = '20px';
    description.style.color = '#808080';
    optionsContent.appendChild(description);
  }

  // Render based on item id (General menu only for Step 2)
  switch(itemData.id) {
    case 'on-startup':
      renderOnStartupOptions(optionsContent);
      break;
    case 'search-engines':
      renderSearchEngineOptions(optionsContent);
      break;
    case 'clear-browsing-data':
      renderClearBrowsingDataButtons(optionsContent);
      break;
    case 'site-filtering':
      // Site filtering shows in 3depth when enabled
      if (siteFilterData) {
        renderSiteFilterIn3depth(optionsContent);
      }
      break;
  }
}

// ============================================
// Clear Options Content
// ============================================
function clearOptionsContent() {
  const optionsContent = document.getElementById('options-content');
  optionsContent.innerHTML = '<p class="placeholder-text">Select a menu item to see its options here.</p>';
}

// ============================================
// Update UI with Settings Data
// ============================================
function updateUIWithSettings() {
  if (!settingsData) return;

  // Update General menu toggles
  const showRecommendedToggle = document.querySelector('input[type="checkbox"][data-id="show-recommended"]');
  if (showRecommendedToggle) {
    showRecommendedToggle.checked = settingsData.recommended_sites_enabled || false;
  }

  const alwaysShowAddressBarToggle = document.querySelector('input[type="checkbox"][data-id="always-show-addressbar"]');
  if (alwaysShowAddressBarToggle) {
    alwaysShowAddressBarToggle.checked = settingsData.lock_control_bar || false;
  }

  // Update Privacy menu toggles
  const cookieSettingsToggle = document.querySelector('input[type="checkbox"][data-id="cookie-settings"]');
  if (cookieSettingsToggle) {
    cookieSettingsToggle.checked = settingsData.enable_cookies || false;
  }

  const doNotTrackToggle = document.querySelector('input[type="checkbox"][data-id="do-not-track"]');
  if (doNotTrackToggle) {
    doNotTrackToggle.checked = settingsData.enable_do_not_track || false;
  }

  const siteFilteringToggle = document.querySelector('input[type="checkbox"][data-id="site-filtering"]');
  if (siteFilteringToggle) {
    // site_filter_index: 0=OFF, 1=APPROVED, 2=BLOCKED
    siteFilteringToggle.checked = (settingsData.site_filter_index || 0) > 0;
  }

  const popupBlockerToggle = document.querySelector('input[type="checkbox"][data-id="popup-blocker"]');
  if (popupBlockerToggle) {
    popupBlockerToggle.checked = settingsData.popup_blocked || false;
  }

  // Update Advanced menu toggles
  const adaptiveStreamingToggle = document.querySelector('input[type="checkbox"][data-id="adaptive-streaming"]');
  if (adaptiveStreamingToggle) {
    adaptiveStreamingToggle.checked = settingsData.enable_mse || false;
  }

  // Update homepage value
  const homepageUrl = settingsData.url_to_restore_homepage || '';
  if (homepageUrl) {
    currentHomePage = homepageUrl;
  }

  // Re-render currently active options if on-startup is visible
  if (currentActiveSubmenu === 'on-startup') {
    const optionsContent = document.getElementById('options-content');
    if (optionsContent && optionsContent.children.length > 1) {
      const itemData = findMenuItemById('on-startup');
      if (itemData) {
        renderOptions(itemData);
      }
    }
  }
}

// ============================================
// Save Setting Value to C++
// ============================================
function saveSettingValue(key, value) {
  // Update local cache
  if (!settingsData) {
    settingsData = {};
  }
  settingsData[key] = value;

  // Send to C++
  DeviceAPI_Request(
    "crow",
    "PreferenceUpdate",
    "",
    {
      key: key,
      value: value
    }
  );
}

// ============================================
// Find Menu Item by ID
// ============================================
function findMenuItemById(itemId) {
  for (const menuData of Object.values(menuStructure)) {
    const item = menuData.items.find(i => i.id === itemId);
    if (item) {
      return item;
    }
  }
  return null;
}

// ============================================
// Render On Startup Options (Radio)
// ============================================
function renderOnStartupOptions(container) {
  const options = [
    { value: 0, text: 'Open the New Tab page' },
    { value: 1, text: 'Continue where I left off' },
    { value: 2, text: 'Home page' }
  ];

  const currentValue = settingsData?.user_startup_option || 0;
  const homepageUrl = settingsData?.url_to_restore_homepage || '';
  if (homepageUrl) {
    currentHomePage = homepageUrl;
  }

  options.forEach((option, index) => {
    if (index === 2) {
      renderHomePageOption(container, option, currentValue);
    } else {
      const elem = createRadioOption(
        'startup-option',
        option.value,
        option.text,
        currentValue === option.value,
        (value) => {
          saveSettingValue('user_startup_option', parseInt(value));
        }
      );
      container.appendChild(elem);
    }
  });
}

// ============================================
// Render Home Page Option with Change Button
// ============================================
function renderHomePageOption(container, option, currentValue) {
  const wrapper = document.createElement('div');
  wrapper.className = 'option-item radio-option';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.gap = '15px';

  // Radio label
  const radioLabel = document.createElement('label');
  radioLabel.className = 'radio-label';

  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'startup-option';
  input.value = option.value;
  input.checked = currentValue === option.value;
  input.addEventListener('change', () => {
    if (input.checked) {
      saveSettingValue('user_startup_option', parseInt(option.value));
    }
  });

  const radioCustom = document.createElement('span');
  radioCustom.className = 'radio-custom';

  const radioText = document.createElement('span');
  radioText.className = 'radio-text';
  radioText.textContent = option.text + ': ';
  radioText.addEventListener('click', (e) => {
    if (!input.checked) {
      input.checked = true;
      input.dispatchEvent(new Event('change'));
    }
  });

  radioLabel.appendChild(input);
  radioLabel.appendChild(radioCustom);
  radioLabel.appendChild(radioText);
  wrapper.appendChild(radioLabel);

  // Home page editor section (inline)
  const editorDiv = document.createElement('div');
  editorDiv.style.display = 'inline-flex';
  editorDiv.style.alignItems = 'center';

  // Display mode
  const displayDiv = document.createElement('div');
  displayDiv.className = 'homepage-editor';
  displayDiv.id = 'homepage-display-mode';

  const display = document.createElement('span');
  display.className = 'homepage-display';
  display.textContent = currentHomePage;

  const changeBtn = document.createElement('button');
  changeBtn.className = 'homepage-change-btn';
  changeBtn.textContent = 'Change';
  changeBtn.style.transition = 'background-color 0.2s, color 0.2s';
  changeBtn.addEventListener('mouseenter', () => {
    changeBtn.style.backgroundColor = 'white';
    changeBtn.style.color = '#808080';
  });
  changeBtn.addEventListener('mouseleave', () => {
    changeBtn.style.backgroundColor = '';
    changeBtn.style.color = '';
  });
  changeBtn.addEventListener('click', () => {
    showHomePageEditor();
  });

  displayDiv.appendChild(display);
  displayDiv.appendChild(changeBtn);

  // Edit mode (initially hidden)
  const editDiv = document.createElement('div');
  editDiv.className = 'homepage-input-container';
  editDiv.id = 'homepage-edit-mode';
  editDiv.style.display = 'none';

  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.className = 'homepage-input';
  urlInput.placeholder = 'Enter URL...';
  urlInput.value = currentHomePage === 'New Tab' ? '' : currentHomePage;

  const okBtn = document.createElement('button');
  okBtn.className = 'homepage-ok-btn';
  okBtn.textContent = 'OK';
  okBtn.addEventListener('click', () => {
    const newUrl = urlInput.value.trim();
    if (newUrl) {
      currentHomePage = newUrl;
      display.textContent = newUrl;
      saveSettingValue('url_to_restore_homepage', newUrl);
    } else {
      currentHomePage = 'New Tab';
      display.textContent = 'New Tab';
      saveSettingValue('url_to_restore_homepage', '');
    }
    hideHomePageEditor();
  });

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'homepage-cancel-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => {
    hideHomePageEditor();
  });

  editDiv.appendChild(urlInput);
  editDiv.appendChild(okBtn);
  editDiv.appendChild(cancelBtn);

  editorDiv.appendChild(displayDiv);
  editorDiv.appendChild(editDiv);

  wrapper.appendChild(editorDiv);
  container.appendChild(wrapper);
}

function showHomePageEditor() {
  const displayMode = document.getElementById('homepage-display-mode');
  const editMode = document.getElementById('homepage-edit-mode');
  if (displayMode) displayMode.style.display = 'none';
  if (editMode) editMode.style.display = 'flex';
  isEditingHomePage = true;
}

function hideHomePageEditor() {
  const displayMode = document.getElementById('homepage-display-mode');
  const editMode = document.getElementById('homepage-edit-mode');
  if (displayMode) displayMode.style.display = 'flex';
  if (editMode) editMode.style.display = 'none';
  isEditingHomePage = false;
}

// ============================================
// Render Search Engine Options (Radio)
// ============================================
function renderSearchEngineOptions(container) {
  const currentIndex = settingsData?.search_engine_index || 0;

  const engines = searchEngines.length > 0 ? searchEngines : [
    { name: 'Google' },
    { name: 'Bing' },
    { name: 'Yahoo' },
    { name: 'DuckDuckGo' }
  ];

  engines.forEach((engine, index) => {
    const elem = createRadioOption(
      'search-engine',
      index,
      engine.name || `Engine ${index + 1}`,
      currentIndex === index,
      (value) => {
        saveSettingValue('search_engine_index', parseInt(value));
      }
    );
    container.appendChild(elem);
  });
}

// ============================================
// Create Radio Option Element
// ============================================
function createRadioOption(name, value, text, checked, onChange) {
  const template = document.getElementById('template-radio-option');
  const clone = template.content.cloneNode(true);

  const radioLabel = clone.querySelector('.radio-label');
  const input = clone.querySelector('input[type="radio"]');
  const radioText = clone.querySelector('.radio-text');

  input.name = name;
  input.value = value;
  input.checked = checked;
  radioText.textContent = text;

  input.addEventListener('change', () => {
    if (input.checked) {
      onChange(value);
    }
  });

  radioText.addEventListener('click', (e) => {
    if (!input.checked) {
      input.checked = true;
      input.dispatchEvent(new Event('change'));
    }
  });

  return clone;
}

// ============================================
// Privacy Menu Functions
// ============================================

// Render Clear Browsing Data Buttons
function renderClearBrowsingDataButtons(container) {
  // Clear Cookies section
  const clearCookiesDesc = document.createElement('p');
  clearCookiesDesc.textContent = 'When deleted, most sites will be signed out.';
  clearCookiesDesc.style.cssText = 'margin: 10px 0; color: #808080; font-size: 14px;';
  container.appendChild(clearCookiesDesc);

  const clearCookiesBtn = document.createElement('button');
  clearCookiesBtn.textContent = 'Clear Cookies';
  clearCookiesBtn.style.cssText = `
    background-color: #666666;
    color: white;
    border: none;
    padding: 12px 24px;
    font-size: 14px;
    cursor: pointer;
    border-radius: 4px;
    width: 220px;
    margin-bottom: 24px;
  `;
  clearCookiesBtn.addEventListener('click', () => {
    showConfirmDialog(
      'Do you want to delete cookies?',
      () => {
        DeviceAPI_Request('crow', 'ClearCookies', '', {}, (response) => {
          showToast('Cookies have been deleted.');
        });
      }
    );
  });
  container.appendChild(clearCookiesBtn);

  // Clear All Browsing Data section
  const clearAllDesc = document.createElement('p');
  clearAllDesc.textContent = 'Clear your browsing history, including cookies.';
  clearAllDesc.style.cssText = 'margin: 10px 0; color: #808080; font-size: 14px;';
  container.appendChild(clearAllDesc);

  const clearAllBtn = document.createElement('button');
  clearAllBtn.textContent = 'Clear All Browsing Data';
  clearAllBtn.style.cssText = `
    background-color: #666666;
    color: white;
    border: none;
    padding: 12px 24px;
    font-size: 14px;
    cursor: pointer;
    border-radius: 4px;
    width: 220px;
  `;
  clearAllBtn.addEventListener('click', () => {
    showConfirmDialog(
      'Do you want to clear all browsing data?',
      () => {
        DeviceAPI_Request('crow', 'ClearAllBrowsingData', '', {}, (response) => {
          showToast('All browsing data has been deleted.');
        });
      }
    );
  });
  container.appendChild(clearAllBtn);
}

// Show Non-Modal Confirm Dialog
function showConfirmDialog(message, onConfirm) {
  const existingDialog = document.getElementById('confirm-dialog');
  if (existingDialog) {
    existingDialog.remove();
  }

  const dialog = document.createElement('div');
  dialog.id = 'confirm-dialog';
  dialog.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: rgb(143, 145, 147);
    padding: 30px;
    border-radius: 8px;
    box-shadow: 0 4px 20px rgba(0,0,0,0.3);
    z-index: 10000;
    min-width: 300px;
  `;

  const messageElem = document.createElement('p');
  messageElem.textContent = message;
  messageElem.style.cssText = 'margin: 0 0 20px 0; font-size: 16px; color: white;';
  dialog.appendChild(messageElem);

  const buttonContainer = document.createElement('div');
  buttonContainer.style.cssText = 'display: flex; justify-content: flex-end; gap: 10px;';

  const noBtn = document.createElement('button');
  noBtn.textContent = 'No';
  noBtn.style.cssText = `
    background-color: rgb(117, 119, 121);
    color: white;
    border: none;
    padding: 10px 20px;
    cursor: pointer;
    border-radius: 4px;
  `;
  noBtn.addEventListener('click', () => {
    dialog.remove();
  });

  const yesBtn = document.createElement('button');
  yesBtn.textContent = 'Yes';
  yesBtn.style.cssText = `
    background-color: rgb(117, 119, 121);
    color: white;
    border: none;
    padding: 10px 20px;
    cursor: pointer;
    border-radius: 4px;
  `;
  yesBtn.addEventListener('click', () => {
    dialog.remove();
    onConfirm();
  });

  buttonContainer.appendChild(noBtn);
  buttonContainer.appendChild(yesBtn);
  dialog.appendChild(buttonContainer);

  document.body.appendChild(dialog);
}

// Show Toast Message
function showToast(message) {
  const existingToast = document.getElementById('toast-message');
  if (existingToast) {
    existingToast.remove();
  }

  const toast = document.createElement('div');
  toast.id = 'toast-message';
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed;
    bottom: 30px;
    left: 50%;
    transform: translateX(-50%);
    background-color: #333;
    color: white;
    padding: 15px 25px;
    border-radius: 4px;
    font-size: 14px;
    z-index: 10001;
  `;

  document.body.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}

// Render Site Filter in 3depth Menu
function renderSiteFilterIn3depth(container) {
  if (!siteFilterData) return;

  // Set initial filter type based on current selection
  const filterType = currentSiteFilterType === 'approved_addition' ? 1 : 2;
  console.log('Initializing site filter type to:', filterType, 'for type:', currentSiteFilterType);
  DeviceAPI_Request('crow', 'SetSiteFilterType', '', { filter_type: filterType });

  // Radio buttons for Approved/Blocked
  const radioGroup = document.createElement('div');
  radioGroup.style.cssText = 'margin-bottom: 20px;';

  const approvedRadio = createSiteFilterRadio3depth('Approved Sites', 'approved_addition', currentSiteFilterType === 'approved_addition');
  const blockedRadio = createSiteFilterRadio3depth('Blocked Sites', 'blocked_cancellation', currentSiteFilterType === 'blocked_cancellation');

  radioGroup.appendChild(approvedRadio);

  // Approved sites UI container
  const approvedUI = createSiteFilterUI3depth('approved_addition');
  approvedUI.style.display = currentSiteFilterType === 'approved_addition' ? 'block' : 'none';
  radioGroup.appendChild(approvedUI);

  radioGroup.appendChild(blockedRadio);

  // Blocked sites UI container
  const blockedUI = createSiteFilterUI3depth('blocked_cancellation');
  blockedUI.style.display = currentSiteFilterType === 'blocked_cancellation' ? 'block' : 'none';
  radioGroup.appendChild(blockedUI);

  container.appendChild(radioGroup);

  // Now update lists after DOM is added
  updateSiteFilterList3depth('approved_addition');
  updateSiteFilterList3depth('blocked_cancellation');
}

// Create Site Filter Radio Button for 3depth
function createSiteFilterRadio3depth(label, type, checked) {
  const container = document.createElement('div');
  container.style.cssText = 'margin: 15px 0;';

  const radioLabel = document.createElement('label');
  radioLabel.style.cssText = 'display: flex; align-items: center; cursor: pointer; font-size: 16px;';

  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'site-filter-type-3depth';
  radio.value = type;
  radio.checked = checked;
  radio.style.cssText = 'width: 20px; height: 20px; margin-right: 10px; cursor: pointer;';

  radio.addEventListener('change', () => {
    if (radio.checked) {
      currentSiteFilterType = type;

      // Call SetSiteFilterType API to update backend
      // approved_addition -> 1 (SITE_FILTER_TYPE_APPROVED)
      // blocked_cancellation -> 2 (SITE_FILTER_TYPE_BLOCKED)
      const filterType = type === 'approved_addition' ? 1 : 2;
      console.log('Setting site filter type to:', filterType, 'for type:', type);
      DeviceAPI_Request('crow', 'SetSiteFilterType', '', { filter_type: filterType });

      // Toggle UI visibility
      const approvedUI = document.getElementById('site-filter-ui-3depth-approved_addition');
      const blockedUI = document.getElementById('site-filter-ui-3depth-blocked_cancellation');
      if (approvedUI) approvedUI.style.display = type === 'approved_addition' ? 'block' : 'none';
      if (blockedUI) blockedUI.style.display = type === 'blocked_cancellation' ? 'block' : 'none';
    }
  });

  const text = document.createElement('span');
  text.textContent = label;

  // Click on text also selects the radio
  text.addEventListener('click', () => {
    if (!radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change'));
    }
  });

  radioLabel.appendChild(radio);
  radioLabel.appendChild(text);
  container.appendChild(radioLabel);

  return container;
}

// Create Site Filter UI for 3depth (input + list)
function createSiteFilterUI3depth(type) {
  const container = document.createElement('div');
  container.id = `site-filter-ui-3depth-${type}`;
  container.style.cssText = 'margin: 20px 0 20px 30px; padding: 20px;';

  // Input field and Add button
  const inputContainer = document.createElement('div');
  inputContainer.style.cssText = 'display: flex; gap: 10px; margin-bottom: 20px;';

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = type === 'approved_addition' ? 'Enter an address that you want to approve' : 'Enter an address that you want to block';
  input.style.cssText = `
    flex: 1;
    padding: 10px;
    font-size: 14px;
    border: 1px solid #ccc;
    border-radius: 4px;
    background-color: white;
    color: black;
    box-shadow: none;
    outline: none;
  `;

  const addBtn = document.createElement('button');
  addBtn.textContent = 'Add';
  addBtn.style.cssText = `
    background-color: #666;
    color: white;
    border: none;
    padding: 10px 20px;
    font-size: 14px;
    cursor: pointer;
    border-radius: 4px;
  `;
  addBtn.addEventListener('click', () => {
    const url = input.value.trim();
    console.log('Add button clicked (3depth), URL:', url, 'type:', type);
    if (url) {
      // Call AddSiteFilterUrl
      DeviceAPI_Request('crow', 'AddSiteFilterUrl', '', { key: type, url: url });
      input.value = '';

      // Immediately refresh data (no delay needed)
      console.log('Requesting GetSiteFilter...');
      DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
    }
  });

  inputContainer.appendChild(input);
  inputContainer.appendChild(addBtn);
  container.appendChild(inputContainer);

  // URL list
  const listContainer = document.createElement('div');
  listContainer.id = `site-filter-list-3depth-${type}`;
  container.appendChild(listContainer);

  // Don't call updateSiteFilterList3depth here - will be called after DOM is added

  return container;
}

// Update Site Filter List for 3depth
function updateSiteFilterList3depth(type) {
  console.log('updateSiteFilterList3depth called for type:', type);
  const listContainer = document.getElementById(`site-filter-list-3depth-${type}`);
  if (!listContainer || !siteFilterData) {
    console.log('listContainer or siteFilterData is null:', { listContainer, siteFilterData });
    return;
  }

  listContainer.innerHTML = '';

  console.log('Full siteFilterData:', JSON.stringify(siteFilterData, null, 2));
  const sites = type === 'approved_addition' ? siteFilterData.approved_sites : siteFilterData.blocked_sites;
  console.log('Sites for', type, ':', sites);
  console.log('Sites type:', typeof sites, 'length:', sites ? sites.length : 'N/A');
  console.log('Sites content:', JSON.stringify(sites, null, 2));
  if (!sites || sites.length === 0) {
    const emptyMsg = document.createElement('p');
    emptyMsg.textContent = 'No sites added';
    emptyMsg.style.cssText = 'color: #999; font-size: 14px;';
    listContainer.appendChild(emptyMsg);
    return;
  }

  sites.forEach((site) => {
    const item = document.createElement('div');
    item.style.cssText = `\n      display: flex;\n      align-items: center;\n      padding: 8px 0;\n    `;

    const checkbox = document.createElement('div');
    checkbox.dataset.value = site;
    checkbox.dataset.checked = 'false';
    checkbox.classList.add('site-checkbox-3depth');
    checkbox.style.cssText = `
      width: 20px;
      height: 20px;
      border: 2px solid #999;
      border-radius: 50%;
      margin-right: 10px;
      cursor: pointer;
      position: relative;
      background-color: white;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      font-weight: bold;
      color: white;
      flex-shrink: 0;
    `;

    // Toggle checkbox on click
    checkbox.addEventListener('click', function() {
      const isChecked = this.dataset.checked === 'true';
      this.dataset.checked = !isChecked ? 'true' : 'false';

      if (!isChecked) {
        this.style.backgroundColor = '#666';
        this.style.borderColor = '#666';
        this.textContent = '✓';
      } else {
        this.style.backgroundColor = 'white';
        this.style.borderColor = '#999';
        this.textContent = '';
      }
    });

    const text = document.createElement('span');
    text.textContent = site;
    text.style.cssText = 'flex: 1; font-size: 14px;';

    item.appendChild(checkbox);
    item.appendChild(text);
    listContainer.appendChild(item);
  });

  // Select All / Delete buttons
  const actionContainer = document.createElement('div');
  actionContainer.style.cssText = 'display: flex; justify-content: flex-end; gap: 10px; margin-top: 15px;';

  const selectAllBtn = document.createElement('button');
  selectAllBtn.textContent = 'Select All';
  selectAllBtn.style.cssText = `
    background-color: #666;
    color: white;
    border: none;
    padding: 8px 16px;
    font-size: 13px;
    cursor: pointer;
    border-radius: 4px;
  `;
  selectAllBtn.addEventListener('click', () => {
    const checkboxes = listContainer.querySelectorAll('.site-checkbox-3depth');
    if (checkboxes.length === 0) return;

    // Check if all are selected
    const allChecked = Array.from(checkboxes).every(cb => cb.dataset.checked === 'true');

    checkboxes.forEach(cb => {
      cb.dataset.checked = allChecked ? 'false' : 'true';

      if (!allChecked) {
        cb.style.backgroundColor = '#666';
        cb.style.borderColor = '#666';
        cb.textContent = '✓';
      } else {
        cb.style.backgroundColor = 'white';
        cb.style.borderColor = '#999';
        cb.textContent = '';
      }
    });

    // Update button text
    selectAllBtn.textContent = allChecked ? 'Select All' : 'Deselect All';
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.textContent = 'Delete';
  deleteBtn.style.cssText = `
    background-color: #666;
    color: white;
    border: none;
    padding: 8px 16px;
    font-size: 13px;
    cursor: pointer;
    border-radius: 4px;
  `;
  deleteBtn.addEventListener('click', () => {
    const checkboxes = listContainer.querySelectorAll('.site-checkbox-3depth');
    const checkedBoxes = Array.from(checkboxes).filter(cb => cb.dataset.checked === 'true');
    const urls = checkedBoxes.map(cb => cb.dataset.value);
    if (urls.length > 0) {
      // Call RemoveSiteFilterUrl
      DeviceAPI_Request('crow', 'RemoveSiteFilterUrl', '', { key: type, urls: urls });

      // Immediately refresh data (no delay needed)
      DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
    }
  });

  actionContainer.appendChild(selectAllBtn);
  actionContainer.appendChild(deleteBtn);
  listContainer.appendChild(actionContainer);
}

// Show Site Filtering Overlay
function showSiteFilteringOverlay() {
  const overlay = document.createElement('div');
  overlay.id = 'site-filter-overlay';
  overlay.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background-color: rgba(0, 0, 0, 0.8);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 9999;
  `;

  const dialog = document.createElement('div');
  dialog.style.cssText = `
    background: rgb(143, 145, 147);
    padding: 40px;
    border-radius: 8px;
    text-align: center;
    min-width: 400px;
  `;

  const message = document.createElement('p');
  message.textContent = 'Do you want to open?';
  message.style.cssText = 'margin: 0 0 30px 0; font-size: 18px; color: white;';
  dialog.appendChild(message);

  const buttonContainer = document.createElement('div');
  buttonContainer.style.cssText = 'display: flex; justify-content: center; gap: 15px;';

  const noBtn = document.createElement('button');
  noBtn.textContent = 'No';
  noBtn.style.cssText = `
    background-color: rgb(117, 119, 121);
    color: white;
    border: none;
    padding: 12px 30px;
    font-size: 16px;
    cursor: pointer;
    border-radius: 4px;
  `;
  noBtn.addEventListener('click', () => {
    // Turn off the toggle when No is clicked
    const siteFilterToggle = document.querySelector('input[type="checkbox"][data-id="site-filtering"]');
    if (siteFilterToggle) {
      siteFilterToggle.checked = false;
      siteFilterToggle.dispatchEvent(new Event('change'));
    }
    overlay.remove();
  });

  const yesBtn = document.createElement('button');
  yesBtn.textContent = 'Yes';
  yesBtn.style.cssText = `
    background-color: rgb(117, 119, 121);
    color: white;
    border: none;
    padding: 12px 30px;
    font-size: 16px;
    cursor: pointer;
    border-radius: 4px;
  `;
  yesBtn.addEventListener('click', () => {
    overlay.remove();
    // Fetch site filter data and render in 3depth menu
    DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
  });

  buttonContainer.appendChild(noBtn);
  buttonContainer.appendChild(yesBtn);
  dialog.appendChild(buttonContainer);
  overlay.appendChild(dialog);

  document.body.appendChild(overlay);
}

// Open Site Filter Popup
function openSiteFilterPopup() {
  // Fetch site filter data
  DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
}

// Render Site Filter Popup
function renderSiteFilterPopup() {
  if (!siteFilterData) return;

  const existingPopup = document.getElementById('site-filter-popup');
  if (existingPopup) {
    existingPopup.remove();
  }

  const popup = document.createElement('div');
  popup.id = 'site-filter-popup';
  popup.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background-color: rgba(0, 0, 0, 0.9);
    padding: 50px;
    box-sizing: border-box;
    overflow-y: auto;
    z-index: 9998;
  `;

  const container = document.createElement('div');
  container.style.cssText = `
    background: white;
    width: 100%;
    max-width: 800px;
    margin: 0 auto;
    padding: 40px;
    border-radius: 8px;
  `;

  // Header with close button
  const header = document.createElement('div');
  header.style.cssText = 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px;';

  const title = document.createElement('h2');
  title.textContent = 'Site Filtering';
  title.style.cssText = 'margin: 0; font-size: 24px;';
  header.appendChild(title);

  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = `
    background: none;
    border: none;
    font-size: 28px;
    cursor: pointer;
    color: #666;
  `;
  closeBtn.addEventListener('click', () => {
    popup.remove();
  });
  header.appendChild(closeBtn);
  container.appendChild(header);

  // Radio buttons for Approved/Blocked
  const radioGroup = document.createElement('div');
  radioGroup.style.cssText = 'margin-bottom: 20px;';

  const approvedRadio = createSiteFilterRadio('Approved Sites', 'approved_addition', currentSiteFilterType === 'approved_addition');
  const blockedRadio = createSiteFilterRadio('Blocked Sites', 'blocked_cancellation', currentSiteFilterType === 'blocked_cancellation');

  radioGroup.appendChild(approvedRadio);

  // Approved sites UI container
  const approvedUI = createSiteFilterUI('approved_addition');
  approvedUI.style.display = currentSiteFilterType === 'approved_addition' ? 'block' : 'none';
  radioGroup.appendChild(approvedUI);

  radioGroup.appendChild(blockedRadio);

  // Blocked sites UI container
  const blockedUI = createSiteFilterUI('blocked_cancellation');
  blockedUI.style.display = currentSiteFilterType === 'blocked_cancellation' ? 'block' : 'none';
  radioGroup.appendChild(blockedUI);

  container.appendChild(radioGroup);
  popup.appendChild(container);
  document.body.appendChild(popup);
}

// Create Site Filter Radio Button
function createSiteFilterRadio(label, type, checked) {
  const container = document.createElement('div');
  container.style.cssText = 'margin: 15px 0;';

  const radioLabel = document.createElement('label');
  radioLabel.style.cssText = 'display: flex; align-items: center; cursor: pointer; font-size: 16px;';

  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'site-filter-type';
  radio.value = type;
  radio.checked = checked;
  radio.style.cssText = 'width: 20px; height: 20px; margin-right: 10px; cursor: pointer;';

  radio.addEventListener('change', () => {
    if (radio.checked) {
      currentSiteFilterType = type;
      // Toggle UI visibility
      const approvedUI = document.getElementById('site-filter-ui-approved_addition');
      const blockedUI = document.getElementById('site-filter-ui-blocked_cancellation');
      if (approvedUI) approvedUI.style.display = type === 'approved_addition' ? 'block' : 'none';
      if (blockedUI) blockedUI.style.display = type === 'blocked_cancellation' ? 'block' : 'none';
    }
  });

  const text = document.createElement('span');
  text.textContent = label;

  // Click on text also selects the radio
  text.addEventListener('click', () => {
    if (!radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change'));
    }
  });

  radioLabel.appendChild(radio);
  radioLabel.appendChild(text);
  container.appendChild(radioLabel);

  return container;
}

// Create Site Filter UI (input + list)
function createSiteFilterUI(type) {
  const container = document.createElement('div');
  container.id = `site-filter-ui-${type}`;
  container.style.cssText = 'margin: 20px 0 20px 30px; padding: 20px;';

  // Input field and Add button
  const inputContainer = document.createElement('div');
  inputContainer.style.cssText = 'display: flex; gap: 10px; margin-bottom: 20px;';

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = type === 'approved_addition' ? 'Enter an address that you want to approve' : 'Enter an address that you want to block';
  input.style.cssText = `
    flex: 1;
    padding: 10px;
    font-size: 14px;
    border: 1px solid #ccc;
    border-radius: 4px;
    background-color: white;
    color: white;
    box-shadow: none;
    outline: none;
  `;

  const addBtn = document.createElement('button');
  addBtn.textContent = 'Add';
  addBtn.style.cssText = `
    background-color: #666;
    color: white;
    border: none;
    padding: 10px 20px;
    font-size: 14px;
    cursor: pointer;
    border-radius: 4px;
  `;
  addBtn.addEventListener('click', () => {
    const url = input.value.trim();
    console.log('Add button clicked (popup), URL:', url, 'type:', type);
    if (url) {
      // Call AddSiteFilterUrl
      DeviceAPI_Request('crow', 'AddSiteFilterUrl', '', { key: type, url: url });
      input.value = '';

      // Immediately refresh data (no delay needed)
      console.log('Requesting GetSiteFilter (popup)...');
      DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
    }
  });

  inputContainer.appendChild(input);
  inputContainer.appendChild(addBtn);
  container.appendChild(inputContainer);

  // URL list
  const listContainer = document.createElement('div');
  listContainer.id = `site-filter-list-${type}`;
  container.appendChild(listContainer);

  updateSiteFilterList(type);

  return container;
}

// Update Site Filter List
function updateSiteFilterList(type) {
  const listContainer = document.getElementById(`site-filter-list-${type}`);
  if (!listContainer || !siteFilterData) return;

  listContainer.innerHTML = '';

  const sites = type === 'approved_addition' ? siteFilterData.approved_sites : siteFilterData.blocked_sites;
  if (!sites || sites.length === 0) {
    const emptyMsg = document.createElement('p');
    emptyMsg.textContent = 'No sites added';
    emptyMsg.style.cssText = 'color: #999; font-size: 14px;';
    listContainer.appendChild(emptyMsg);
    return;
  }

  sites.forEach((site) => {
    const item = document.createElement('div');
    item.style.cssText = `\n      display: flex;\n      align-items: center;\n      padding: 8px 0;\n    `;

    const checkbox = document.createElement('div');
    checkbox.dataset.value = site;
    checkbox.dataset.checked = 'false';
    checkbox.classList.add('site-checkbox');
    checkbox.style.cssText = `
      width: 20px;
      height: 20px;
      border: 2px solid #999;
      border-radius: 50%;
      margin-right: 10px;
      cursor: pointer;
      position: relative;
      background-color: white;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      font-weight: bold;
      color: white;
      flex-shrink: 0;
    `;

    // Toggle checkbox on click
    checkbox.addEventListener('click', function() {
      const isChecked = this.dataset.checked === 'true';
      this.dataset.checked = !isChecked ? 'true' : 'false';

      if (!isChecked) {
        this.style.backgroundColor = '#666';
        this.style.borderColor = '#666';
        this.textContent = '✓';
      } else {
        this.style.backgroundColor = 'white';
        this.style.borderColor = '#999';
        this.textContent = '';
      }
    });

    const text = document.createElement('span');
    text.textContent = site;
    text.style.cssText = 'flex: 1; font-size: 14px;';

    item.appendChild(checkbox);
    item.appendChild(text);
    listContainer.appendChild(item);
  });

  // Select All / Delete buttons
  const actionContainer = document.createElement('div');
  actionContainer.style.cssText = 'display: flex; justify-content: flex-end; gap: 10px; margin-top: 15px;';

  const selectAllBtn = document.createElement('button');
  selectAllBtn.textContent = 'Select All';
  selectAllBtn.style.cssText = `
    background-color: #666;
    color: white;
    border: none;
    padding: 8px 16px;
    font-size: 13px;
    cursor: pointer;
    border-radius: 4px;
  `;
  selectAllBtn.addEventListener('click', () => {
    const checkboxes = listContainer.querySelectorAll('.site-checkbox');
    if (checkboxes.length === 0) return;

    // Check if all are selected
    const allChecked = Array.from(checkboxes).every(cb => cb.dataset.checked === 'true');

    checkboxes.forEach(cb => {
      cb.dataset.checked = allChecked ? 'false' : 'true';

      if (!allChecked) {
        cb.style.backgroundColor = '#666';
        cb.style.borderColor = '#666';
        cb.textContent = '✓';
      } else {
        cb.style.backgroundColor = 'white';
        cb.style.borderColor = '#999';
        cb.textContent = '';
      }
    });

    // Update button text
    selectAllBtn.textContent = allChecked ? 'Select All' : 'Deselect All';
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.textContent = 'Delete';
  deleteBtn.style.cssText = `
    background-color: #666;
    color: white;
    border: none;
    padding: 8px 16px;
    font-size: 13px;
    cursor: pointer;
    border-radius: 4px;
  `;
  deleteBtn.addEventListener('click', () => {
    const checkboxes = listContainer.querySelectorAll('.site-checkbox');
    const checkedBoxes = Array.from(checkboxes).filter(cb => cb.dataset.checked === 'true');
    const urls = checkedBoxes.map(cb => cb.dataset.value);
    if (urls.length > 0) {
      // Call RemoveSiteFilterUrl
      DeviceAPI_Request('crow', 'RemoveSiteFilterUrl', '', { key: type, urls: urls });

      // Immediately refresh data (no delay needed)
      DeviceAPI_Request('crow', 'GetSiteFilter', 'Event_GetSiteFilter', {});
    }
  });

  actionContainer.appendChild(selectAllBtn);
  actionContainer.appendChild(deleteBtn);
  listContainer.appendChild(actionContainer);
}

// Event listener for GetSiteFilter response
window.addEventListener('Event_GetSiteFilter', (e) => {
  console.log('Event_GetSiteFilter received:', e.detail);
  if (e.detail && e.detail.result) {
    siteFilterData = e.detail.result;
    console.log('siteFilterData updated:', siteFilterData);
    console.log('currentActiveSubmenu:', currentActiveSubmenu);

    // Update currentSiteFilterType based on filter_type from backend
    // 0 = OFF (default to approved), 1 = APPROVED, 2 = BLOCKED
    if (siteFilterData.filter_type === 1) {
      currentSiteFilterType = 'approved_addition';
    } else if (siteFilterData.filter_type === 2) {
      currentSiteFilterType = 'blocked_cancellation';
    } else {
      // Default to approved if OFF
      currentSiteFilterType = 'approved_addition';
    }
    console.log('currentSiteFilterType set to:', currentSiteFilterType, 'based on filter_type:', siteFilterData.filter_type);

    // Update popup if it's open
    const popup = document.getElementById('site-filter-popup');
    if (popup) {
      console.log('Updating popup lists');
      updateSiteFilterList('approved_addition');
      updateSiteFilterList('blocked_cancellation');
    }

    // Render in 3depth menu if site-filtering is active
    const itemData = findMenuItemById('site-filtering');
    if (itemData && currentActiveSubmenu === 'site-filtering') {
      console.log('Calling renderOptions for site-filtering');
      renderOptions(itemData);
    }
  }
});
