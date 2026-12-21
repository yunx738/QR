// whitelist.js (Refactored)
import * as Constants from './constants.js';
import { fetchQuickReplies, getThirdPartyRegistry } from './api.js';
import { Logger, LogCategory } from './logger.js';
import { syncTwinTailDomButton, restoreTwinTailDomButton } from './compat-twintail.js';

// 仅在状态真正变化时写 class，避免无效的 style recalc
function setClassFlag(el, className, shouldHave) {
    if (!el || !el.classList) return;
    if (el.classList.contains(className) !== shouldHave) {
        el.classList.toggle(className, shouldHave);
    }
}

function setImportantStyle(el, prop, value) {
    if (!el || !el.style) return;
    if (el.style.getPropertyValue(prop) !== value || el.style.getPropertyPriority(prop) !== 'important') {
        el.style.setProperty(prop, value, 'important');
    }
}

// 检查某个 ID 是否在白名单中 (合并用户定义 + 内置)
function checkIsWhitelisted(id, userWhitelist) {
    if (!id) return false;
    // 1. 检查内置白名单
    if (Constants.BUILTIN_WHITELIST.includes(id)) return true;
    // 2. 检查用户白名单
    return userWhitelist.includes(id);
}

// 核心处理函数
function processElement(element, userWhitelist, qrSets, processedEls) {
    if (!element || !element.classList) return;
    if (processedEls) processedEls.add(element);

    let idToCheck = null;
    let detectionType = 'Unknown';
    
    // [DEBUG] 打印正在处理的每一个相关 DOM 元素的基础信息（仅调试模式执行，避免高频序列化 innerHTML）
    if (Logger.isDebugEnabled() && (element.classList.contains('qr--buttons') || element.id.startsWith('script_container_'))) {
        Logger.debug(LogCategory.WHITELIST, `[ProcessElement] 正在检查 DOM 元素`, {
            tagName: element.tagName,
            id: element.id,
            className: element.className,
            innerHTMLPrefix: element.innerHTML.substring(0, 30)
        });
    }

    // 1. 识别 Input Helper / Custom Buttons
    if (element.id && Constants.BUILTIN_WHITELIST.includes(element.id)) {
        idToCheck = element.id;
        detectionType = 'Builtin_ID';
    }
    // 2. 识别 JSR 容器
    else if (element.id && element.id.startsWith('script_container_')) {
        const scriptId = element.id.substring('script_container_'.length);
        idToCheck = `JSR::${scriptId}`;
        detectionType = 'JSR_Container';
    }
    // 3. 识别 QR v2 Set 容器
    else if (element.classList.contains('qr--buttons')) {
        const setData = qrSets ? qrSets.get(element) : null;
        
        if (setData?.name) {
            idToCheck = `QRV2::${setData.name}`;
            detectionType = 'QRV2_Set';
        } else if (Logger.isDebugEnabled()) {
            // [CRITICAL DEBUG] 如果是 qr--buttons 但无法从 sets 中获取，说明引用不匹配！
            // 仅调试模式执行 outerHTML / isEqualNode 深度比对，避免常规路径阻塞主线程
            Logger.warn(LogCategory.WHITELIST, `[ProcessElement] 发现孤立的 qr--buttons，无法匹配到 API 数据!`, {
                elementOuterHTML: element.outerHTML.substring(0, 100)
            });

            // 深度比对：遍历 Map 中的所有 Key，检查是否"长得一样"但"引用不同"
            let matchFoundByStructure = false;
            qrSets?.forEach((val, keyDom) => {
                const isRefEqual = (keyDom === element);
                const isEqualNode = keyDom.isEqualNode(element);
                const isOuterHtmlEqual = keyDom.outerHTML === element.outerHTML;

                if (isEqualNode || isOuterHtmlEqual) {
                    Logger.error(LogCategory.WHITELIST, `[引用失效确认] 找到结构相同的 DOM，但引用不相等!`, {
                        setName: val.name,
                        refEqual: isRefEqual,     // 预期为 false
                        nodeEqual: isEqualNode,   // 预期为 true
                        htmlEqual: isOuterHtmlEqual // 预期为 true
                    });
                    matchFoundByStructure = true;
                }
            });

            if (!matchFoundByStructure) {
                Logger.warn(LogCategory.WHITELIST, `[ProcessElement] 该 qr--buttons 在 API 缓存中完全不存在对应的结构`);
            }
        }
    }

    // 核心日志与处理（热路径降为 debug，避免默认 INFO 级高频刷屏与对象分配）
    if (idToCheck) {
        const isWhitelisted = checkIsWhitelisted(idToCheck, userWhitelist);
        const action = isWhitelisted ? 'SHOW (Whitelist)' : 'HIDE';

        Logger.debug(LogCategory.CORE, `匹配成功: ${detectionType} -> ${idToCheck}`, {
            whitelisted: isWhitelisted,
            action: action
        });

        setClassFlag(element, 'qrq-whitelisted-original', isWhitelisted);
        setClassFlag(element, 'qrq-hidden-by-plugin', !isWhitelisted);
    } else {
        setClassFlag(element, 'qrq-whitelisted-original', false);
        setClassFlag(element, 'qrq-hidden-by-plugin', false);
    }
}

// 缓存 QR Sets 映射 (单次 applyWhitelistDOMChanges 内仅构建一次)
let allQrSetsCache = new Map();
function getAllQrSets(qrApi) {
    allQrSetsCache.clear();
    let totalFound = 0;

    const collect = (list, source) => {
        if (!Array.isArray(list)) return;
        list.forEach(link => {
            if (link?.set?.dom && link.set.name) {
                allQrSetsCache.set(link.set.dom, { name: link.set.name, source });
                totalFound++;
                if (Logger.isDebugEnabled()) {
                    // [DEBUG] 记录缓存的 DOM 特征
                    Logger.debug(LogCategory.WHITELIST, `[MapCache] 存入集合: ${link.set.name}`, {
                        source,
                        domId: link.set.dom.id,
                        domClass: link.set.dom.className,
                        childCount: link.set.dom.children.length
                    });
                }
            }
        });
    };
    
    collect(qrApi?.settings?.config?.setList, 'global');
    collect(qrApi?.settings?.chatConfig?.setList, 'chatConfig');
    collect(qrApi?.settings?.charConfig?.setList, 'charConfig');
    
    Logger.debug(LogCategory.WHITELIST, `[getAllQrSets] 缓存构建完成，共 ${totalFound} 个集合`);
    return allQrSetsCache;
}

export function applyWhitelistDOMChanges() {
    const qrBar = document.getElementById('qr--bar');
    if (!qrBar) {
        restoreTwinTailDomButton();
        Logger.warn(LogCategory.WHITELIST, '未找到 #qr--bar 元素，停止 DOM 更新');
        return;
    }
    
    const settings = window.SillyTavern?.getContext()?.extensionSettings?.[Constants.EXTENSION_NAME];
    if (!settings) return;
    
    Logger.debug(LogCategory.CORE, '=== 开始执行白名单 DOM 更新 ===');
    
    if (Logger.isDebugEnabled()) {
        // [DEBUG] 打印当前 qr--bar 的子元素概览，确认容器是否存在
        Logger.debug(LogCategory.WHITELIST, `[QR-BAR Snapshot] 子元素数量: ${qrBar.children.length}`, {
            children: Array.from(qrBar.children).map(c => `${c.tagName}#${c.id}.${c.className}`)
        });
    }

    const userWhitelist = Array.isArray(settings.whitelist) ? settings.whitelist : [];
    const pluginEnabled = settings?.enabled !== false;
    const qrApi = window.quickReplyApi;

    // 记录旧状态元素，按差异更新，避免全清再全加造成的无谓 style recalc
    const elementsToReset = qrBar.querySelectorAll('.qrq-whitelisted-original, .qrq-hidden-by-plugin, .qrq-wrapper-visible, .qrq-mixed-content');

    if (!pluginEnabled) {
        elementsToReset.forEach(el => {
            setClassFlag(el, 'qrq-whitelisted-original', false);
            setClassFlag(el, 'qrq-hidden-by-plugin', false);
            setClassFlag(el, 'qrq-wrapper-visible', false);
            setClassFlag(el, 'qrq-mixed-content', false);
        });
        restoreTwinTailDomButton();
        setClassFlag(document.body, 'qra-enabled', false);
        setClassFlag(document.body, 'qra-disabled', true);
        return;
    }
    setClassFlag(document.body, 'qra-enabled', true);

    const processedEls = new Set();

    // --- 第三方特殊按钮预处理 (动态注册表机制) ---
    const thirdPartyRegistry = getThirdPartyRegistry();

    thirdPartyRegistry.forEach(ext => {
        const domId = ext.dom_id;
        const isWhitelisted = userWhitelist.includes(domId);

        const btns = document.querySelectorAll(`[id="${domId}"]`);

        if (domId === 'pt-wb-common-button') {
            const fallbackBar = document.getElementById('pt-wb-common-fallback-bar');
            if (fallbackBar) {
                processedEls.add(fallbackBar);
                setClassFlag(fallbackBar, 'qrq-hidden-by-plugin', !isWhitelisted);
            }
        }

        btns.forEach(btn => {
            processedEls.add(btn);
            setClassFlag(btn, 'qrq-whitelisted-original', isWhitelisted);
            setClassFlag(btn, 'qrq-hidden-by-plugin', !isWhitelisted);
        });
    });

    // --- LWB 按钮特殊处理 + 去重 (修复非合并模式下的双重显示) ---
    if (window.XBTasks) {
        // 获取当前角色的所有任务名，用于比对
        const charTasksNames = new Set();
        if (window.XBTasks.character && Array.isArray(window.XBTasks.character)) {
            window.XBTasks.character.forEach(t => charTasksNames.add(t.name));
        }

        const seenTasks = new Set();
        const lwbButtons = qrBar.querySelectorAll('.xiaobaix-task-button');
        lwbButtons.forEach(btn => {
            processedEls.add(btn);
            const taskName = btn.dataset.taskName;
            let isWhite = false;

            if (charTasksNames.has(taskName)) {
                isWhite = userWhitelist.includes('LWB::Character_Set');
            } else {
                isWhite = userWhitelist.some(wid => wid.endsWith(`::${taskName}`) && wid.startsWith('LWB::'));
            }

            if (isWhite && taskName) {
                if (seenTasks.has(taskName)) {
                    isWhite = false;
                } else {
                    seenTasks.add(taskName);
                }
            }

            Logger.debug(LogCategory.CORE, `检测 LWB 按钮: ${taskName}`, {
                scope: charTasksNames.has(taskName) ? 'Character' : 'Global/Preset',
                isWhitelisted: isWhite
            });

            setClassFlag(btn, 'qrq-whitelisted-original', isWhite);
            setClassFlag(btn, 'qrq-hidden-by-plugin', !isWhite);
        });
    }

    // --- 容器处理 (支持 ST 合并模式 Wrapper) ---
    // 查找是否包裹在 wrapper 中
    let wrapper = null;
    for (const child of qrBar.children) {
        // Wrapper 特征：没有ID，包含 qr--buttons 子元素
        if (!child.id && child.querySelector('.qr--buttons')) {
            wrapper = child;
            break;
        }
    }

    // 单次构建 QR Sets 映射，供所有 .qr--buttons 容器复用
    const qrSets = getAllQrSets(qrApi);

    // --- 核心逻辑优化：处理所有容器 (包括 Wrapper 内部和外部) ---
    // 1. 首先运行基础显隐逻辑
    const allContainers = qrBar.querySelectorAll('.qr--buttons, [id^="script_container_"]');
    allContainers.forEach(el => processElement(el, userWhitelist, qrSets, processedEls));

    // 清理不再参与本轮判定的旧状态元素（保留 #tt-qr-bar-btn 交给旁路兼容模块处理）
    elementsToReset.forEach(el => {
        if (!processedEls.has(el) && el.id !== 'tt-qr-bar-btn') {
            setClassFlag(el, 'qrq-whitelisted-original', false);
            setClassFlag(el, 'qrq-hidden-by-plugin', false);
            setClassFlag(el, 'qrq-wrapper-visible', false);
            setClassFlag(el, 'qrq-mixed-content', false);
        }
    });

    // 双马尾插件（JSR）直挂按钮旁路显隐与白名单去重（需在容器基础标记后、混合容器判定前执行）
    syncTwinTailDomButton(userWhitelist);

    // 2. 二次检查：处理"混合状态"
    allContainers.forEach(container => {
        const isJsrContainer = container.id && container.id.startsWith('script_container_');
        const isSelfWhitelisted = container.classList.contains('qrq-whitelisted-original');

        setClassFlag(container, 'qrq-wrapper-visible', false);

        if (isJsrContainer && !isSelfWhitelisted) {
            setClassFlag(container, 'qrq-mixed-content', false);
            return; // 跳过 JSR 容器的混合检测
        }

        const hasVisibleChild = Boolean(container.querySelector('.qrq-whitelisted-original'));
        if (hasVisibleChild) {
            setClassFlag(container, 'qrq-hidden-by-plugin', false);
            setClassFlag(container, 'qrq-mixed-content', true);
        } else {
            setClassFlag(container, 'qrq-mixed-content', false);
        }
    });

    // --- Wrapper 特殊处理 (保持原有的 ST 合并模式逻辑) ---
    if (wrapper) {
        processedEls.add(wrapper);
        const hasWhitelistedInner = wrapper.querySelector('.qrq-whitelisted-original');
        const hasBuiltIn = Constants.BUILTIN_WHITELIST.some(id => wrapper.querySelector(`#${id}`));
        const hasMixed = wrapper.querySelector('.qrq-mixed-content');
        const showWrapper = Boolean(hasWhitelistedInner || hasBuiltIn || hasMixed);

        setClassFlag(wrapper, 'qrq-wrapper-visible', showWrapper);
        setClassFlag(wrapper, 'qrq-hidden-by-plugin', !showWrapper);
        setClassFlag(wrapper, 'qrq-mixed-content', false);
    }

    // 过滤菜单项显示 (如果已在白名单显示，则从菜单中移除)
    filterMenuItems(userWhitelist);

    Logger.debug(LogCategory.WHITELIST, '白名单 DOM 变更应用完成');
}

function filterMenuItems(whitelist) {
    // 隐藏菜单中那些已经在白名单里的项目
    const items = document.querySelectorAll(`.${Constants.CLASS_ACTION_ITEM}`);
    items.forEach(btn => {
        let id = '';
        const source = btn.dataset.source;
        if (source === 'JSSlashRunner') id = `JSR::${btn.dataset.scriptId}`;
        else if (source === 'QuickReplyV2') id = `QRV2::${btn.dataset.setName}`;
        else if (source === 'LittleWhiteBox') {
            // 特殊处理 LWB 角色任务
            if (btn.dataset.taskScope === 'character') {
                id = 'LWB::Character_Set';
            } else {
                id = `LWB::${btn.dataset.taskScope}::${btn.dataset.taskId}`;
            }
        }
        else if (source === 'RawDomElement') id = btn.dataset.domId;

        // 仅在值真正变化时写入 inline style，减少无效重排/重绘
        const targetDisplay = (id && checkIsWhitelisted(id, whitelist)) ? 'none' : 'flex';
        setImportantStyle(btn, 'display', targetDisplay);
    });

    // 若某分组容器内全部按钮被白名单隐藏，则同步隐藏外层 .qr-action-group 容器
    document.querySelectorAll('#qr-assistant .qr-action-group').forEach(group => {
        const hasVisibleBtn = Array.from(group.querySelectorAll(`.${Constants.CLASS_ACTION_ITEM}`))
            .some(b => b.style.display !== 'none');
        setImportantStyle(group, 'display', hasVisibleBtn ? 'flex' : 'none');
    });
}

// 过滤与快捷回复栏无关的 DOM 变更，避免 #send_form 内文本/输入框抖动触发全量刷新
function isRelevantBarMutation(mutation, qrBar, thirdPartyIds) {
    if (mutation.type !== 'childList') return false;
    const target = mutation.target;
    if (target && target.nodeType === 1) {
        if (target.id === 'quick-reply-rocket-button' || target.closest?.('#quick-reply-rocket-button, #qr-assistant')) {
            return false;
        }
        if (qrBar && (target === qrBar || qrBar.contains(target))) {
            return true;
        }
    }

    const matchesRelevantNode = (node) => {
        if (!node || node.nodeType !== 1) return false;
        if (node.id === 'qr--bar' || node.id === 'tt-qr-bar-btn' || node.id === 'pt-wb-common-fallback-bar') return true;
        if (node.id && (node.id.startsWith('script_container_') || thirdPartyIds.has(node.id) || Constants.BUILTIN_WHITELIST.includes(node.id))) return true;
        if (node.classList?.contains('qr--buttons') || node.classList?.contains('xiaobaix-task-button')) return true;
        if (node.querySelector) {
            if (node.querySelector('#qr--bar, .qr--buttons, [id^="script_container_"], .xiaobaix-task-button, #tt-qr-bar-btn')) {
                return true;
            }
            for (const id of thirdPartyIds) {
                if (node.querySelector(`[id="${id}"]`)) return true;
            }
        }
        return false;
    };

    for (let i = 0; i < mutation.addedNodes.length; i++) {
        if (matchesRelevantNode(mutation.addedNodes[i])) return true;
    }
    for (let i = 0; i < mutation.removedNodes.length; i++) {
        if (matchesRelevantNode(mutation.removedNodes[i])) return true;
    }
    return false;
}

// 简单的防抖观察者（按实例去重，避免回退监听整个 document.body）
let debounceTimer = null;
let barObserver = null;
let barObserverRetryTimer = null;
export function observeBarMutations(retries = 10) {
    const target = document.getElementById('send_form');
    if (!target) {
        if (retries > 0) {
            clearTimeout(barObserverRetryTimer);
            barObserverRetryTimer = setTimeout(() => observeBarMutations(retries - 1), 300);
        }
        return;
    }

    clearTimeout(barObserverRetryTimer);
    barObserverRetryTimer = null;

    if (barObserver) {
        barObserver.disconnect();
        barObserver = null;
    }

    let cachedThirdPartyRegistry = null;
    let cachedThirdPartyLen = -1;
    let cachedThirdPartyIds = new Set();
    barObserver = new MutationObserver((mutations) => {
        let hasElementChange = false;
        for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.type !== 'childList') continue;
            for (let j = 0; j < m.addedNodes.length; j++) {
                if (m.addedNodes[j].nodeType === 1) { hasElementChange = true; break; }
            }
            if (hasElementChange) break;
            for (let j = 0; j < m.removedNodes.length; j++) {
                if (m.removedNodes[j].nodeType === 1) { hasElementChange = true; break; }
            }
            if (hasElementChange) break;
        }
        if (!hasElementChange) return;

        const qrBar = document.getElementById('qr--bar');
        const registry = getThirdPartyRegistry();
        if (registry !== cachedThirdPartyRegistry || registry.length !== cachedThirdPartyLen) {
            cachedThirdPartyRegistry = registry;
            cachedThirdPartyLen = registry.length;
            cachedThirdPartyIds = new Set(registry.map(ext => ext.dom_id).filter(Boolean));
        }
        const hasRelevant = mutations.some(m => isRelevantBarMutation(m, qrBar, cachedThirdPartyIds));
        if (!hasRelevant) return;

        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            applyWhitelistDOMChanges();

            // 仅在设置面板已加载且未折叠隐藏时刷新白名单列表
            const listEl = document.getElementById('qrq-non-whitelisted-list');
            if (listEl && !listEl.closest('.drawer-content.closedDrawer')
                && window.quickReplyMenu && typeof window.quickReplyMenu.populateWhitelistManagementUI === 'function') {
                window.quickReplyMenu.populateWhitelistManagementUI();
            }
        }, 200);
    });
    barObserver.observe(target, { childList: true, subtree: true });
}
