// 后台：点击图标打开侧边栏；右键菜单把网页图片加入标题助手

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'add-image',
      title: '添加此图片到「商品标题助手」',
      contexts: ['image']
    });
    chrome.contextMenus.create({
      id: 'open-panel',
      title: '用当前页面生成标题',
      contexts: ['page', 'selection']
    });
  });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  // 必须先在用户手势内打开侧边栏
  if (tab && tab.windowId !== undefined) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
  if (info.menuItemId === 'add-image' && info.srcUrl) {
    const { pendingImages = [] } = await chrome.storage.session.get('pendingImages');
    pendingImages.push(info.srcUrl);
    await chrome.storage.session.set({ pendingImages });
  } else if (info.menuItemId === 'open-panel') {
    await chrome.storage.session.set({
      pendingGrab: { time: Date.now(), selection: info.selectionText || '' }
    });
  }
});
