// compat-twintail.js - 双马尾插件（JSR）零侵入旁路兼容模块
// 未安装或未启用双马尾插件时，所有函数均在首个 DOM 检查即刻返回，不影响原有按钮生命周期。

import { collectJsrScriptMetadata } from './jsr-utils.js';

const TWINTAIL_DOM_BTN_ID = 'tt-qr-bar-btn';
const TWINTAIL_SCRIPT_NAME_PREFIX = '双马尾插件';
const TWINTAIL_LAUNCHER_BTN_NAME = '⚙ 双马尾插件';
const TWINTAIL_LAUNCHER_BTN_KEYWORD = '双马尾';

const savedDisplayMap = new WeakMap();
const TWINTAIL_SCRIPT_CACHE_TTL_MS = 5000;
let cachedTwinTailScriptId = null;
let cachedTwinTailScriptCheckedAt = 0;

function setClassFlag(el, className, shouldHave) {
    if (!el || !el.classList) return;
    if (el.classList.contains(className) !== shouldHave) {
        el.classList.toggle(className, shouldHave);
    }
}

function getTwinTailDomButton() {
    return document.getElementById(TWINTAIL_DOM_BTN_ID);
}

function isTwinTailScriptName(scriptName) {
    return typeof scriptName === 'string' && scriptName.trim().startsWith(TWINTAIL_SCRIPT_NAME_PREFIX);
}

function findEnabledTwinTailScriptId() {
    const getButtons = window.TavernHelper?.getAllEnabledScriptButtons;
    if (typeof getButtons !== 'function') return null;

    let enabledButtonsMap;
    try {
        enabledButtonsMap = getButtons();
    } catch {
        return null;
    }
    if (!enabledButtonsMap || typeof enabledButtonsMap !== 'object') return null;

    // 优先命中短 TTL 缓存，避免每次 DOM 变更都触发 collectJsrScriptMetadata() 的全量脚本树深拷贝
    const now = Date.now();
    if (cachedTwinTailScriptId && (now - cachedTwinTailScriptCheckedAt) < TWINTAIL_SCRIPT_CACHE_TTL_MS) {
        const cachedBtns = enabledButtonsMap[cachedTwinTailScriptId];
        if (Array.isArray(cachedBtns) && cachedBtns.length > 0) {
            return cachedTwinTailScriptId;
        }
    }

    const scriptIds = Object.keys(enabledButtonsMap);

    // 先做零深拷贝的精确入口按钮名匹配
    for (const scriptId of scriptIds) {
        const buttons = enabledButtonsMap[scriptId];
        if (!Array.isArray(buttons) || buttons.length === 0) continue;
        if (buttons.some((btn) => btn?.button_name?.trim() === TWINTAIL_LAUNCHER_BTN_NAME)) {
            cachedTwinTailScriptId = scriptId;
            cachedTwinTailScriptCheckedAt = now;
            return scriptId;
        }
    }

    // 仅在精确匹配未命中时回退脚本元数据（前缀 + 关键字）查询
    const { scriptNameMap } = collectJsrScriptMetadata();

    for (const scriptId of scriptIds) {
        const buttons = enabledButtonsMap[scriptId];
        if (!Array.isArray(buttons) || buttons.length === 0) continue;

        const scriptName = scriptNameMap.get(scriptId);
        const matchesByName = isTwinTailScriptName(scriptName)
            && buttons.some((btn) => btn?.button_name?.includes(TWINTAIL_LAUNCHER_BTN_KEYWORD));

        if (matchesByName) {
            cachedTwinTailScriptId = scriptId;
            cachedTwinTailScriptCheckedAt = now;
            return scriptId;
        }
    }

    cachedTwinTailScriptId = null;
    cachedTwinTailScriptCheckedAt = now;
    return null;
}

function hideTwinTailDomButton(domBtn) {
    if (!savedDisplayMap.has(domBtn)) {
        const currentValue = domBtn.style.getPropertyValue('display');
        if (currentValue !== 'none') {
            savedDisplayMap.set(domBtn, {
                value: currentValue,
                priority: domBtn.style.getPropertyPriority('display'),
            });
        }
    }
    if (domBtn.style.getPropertyValue('display') !== 'none' || domBtn.style.getPropertyPriority('display') !== 'important') {
        domBtn.style.setProperty('display', 'none', 'important');
    }
    setClassFlag(domBtn, 'qrq-hidden-by-plugin', true);
    setClassFlag(domBtn, 'qrq-whitelisted-original', false);
}

export function restoreTwinTailDomButton(domBtn = getTwinTailDomButton()) {
    if (!domBtn) return;

    if (savedDisplayMap.has(domBtn)) {
        const original = savedDisplayMap.get(domBtn);
        savedDisplayMap.delete(domBtn);
        if (original.value) {
            domBtn.style.setProperty('display', original.value, original.priority || '');
        } else {
            domBtn.style.removeProperty('display');
        }
    }

    setClassFlag(domBtn, 'qrq-hidden-by-plugin', false);
    setClassFlag(domBtn, 'qrq-whitelisted-original', false);
}

/**
 * 旁路显示标签映射：仅当存在双马尾直挂 DOM 按钮且匹配其主入口按钮时，
 * 优先使用实际输入栏按钮文本，不改动 buttonId 或触发链路。
 */
export function resolveTwinTailMenuLabel(scriptName, originalLabel) {
    if (!originalLabel) return originalLabel;
    const isTwinTailEntry = (isTwinTailScriptName(scriptName) && originalLabel.includes(TWINTAIL_LAUNCHER_BTN_KEYWORD))
        || originalLabel === TWINTAIL_LAUNCHER_BTN_NAME;
    if (!isTwinTailEntry) return originalLabel;

    const domBtn = getTwinTailDomButton();
    if (!domBtn) return originalLabel;

    const domLabel = domBtn.textContent?.trim();
    return domLabel || originalLabel;
}

function isTwinTailLauncherText(text) {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    return Boolean(trimmed) && (trimmed === TWINTAIL_LAUNCHER_BTN_NAME || trimmed.includes(TWINTAIL_LAUNCHER_BTN_KEYWORD));
}

function hideDuplicateTwinTailJsrButton(scriptId, domBtn) {
    const scriptContainer = document.getElementById(`script_container_${scriptId}`);
    if (!scriptContainer) return;

    const children = Array.from(scriptContainer.children);
    // 排除 #tt-qr-bar-btn 本身：当无普通 QR 集合时双马尾可能直接挂进带 .qr--buttons 的 script_container 内
    const matchingChildren = children.filter((child) =>
        child !== domBtn
        && (!domBtn || !child.contains(domBtn))
        && isTwinTailLauncherText(child.textContent));
    if (matchingChildren.length === 0) return;

    const containsDomBtn = Boolean(domBtn && scriptContainer.contains(domBtn));
    if (!containsDomBtn && matchingChildren.length === children.length) {
        scriptContainer.classList.remove('qrq-whitelisted-original');
        scriptContainer.classList.add('qrq-hidden-by-plugin');
    } else {
        matchingChildren.forEach((child) => {
            child.classList.remove('qrq-whitelisted-original');
            child.classList.add('qrq-hidden-by-plugin');
        });
    }
}

/**
 * 旁路白名单显隐同步：根据双马尾 JSR 脚本的 `JSR::<scriptId>` 白名单状态
 * 同步控制直挂按钮 `#tt-qr-bar-btn` 的显隐；未找到对应启用 JSR 入口时恢复原样。
 * 白名单显示时优先保留 `#tt-qr-bar-btn`，自动去重隐藏同功能的 JSR 入口按钮。
 */
export function syncTwinTailDomButton(userWhitelist) {
    const domBtn = getTwinTailDomButton();
    if (!domBtn) return;

    const scriptId = findEnabledTwinTailScriptId();
    if (!scriptId) {
        restoreTwinTailDomButton(domBtn);
        return;
    }

    const whitelistId = `JSR::${scriptId}`;
    const isWhitelisted = Array.isArray(userWhitelist) && userWhitelist.includes(whitelistId);

    if (isWhitelisted) {
        restoreTwinTailDomButton(domBtn);
        domBtn.classList.add('qrq-whitelisted-original');
        hideDuplicateTwinTailJsrButton(scriptId, domBtn);
    } else {
        hideTwinTailDomButton(domBtn);
    }
}
