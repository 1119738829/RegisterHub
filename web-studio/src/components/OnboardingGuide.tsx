import { type CSSProperties, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  MousePointerClick,
  Sparkles,
  X,
} from 'lucide-react';
import type { ConsoleMeta, HubRouteId, RouteId } from '../types';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { Badge, Button, cn, useOverlayEscape, useToast } from './UiPrimitives';

const SPOTLIGHT_DONE_KEY = 'ar_studio_spotlight_v1_done';

export function hasCompletedSpotlightTour(): boolean {
  try {
    return localStorage.getItem(SPOTLIGHT_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSpotlightTourCompleted(): void {
  try {
    localStorage.setItem(SPOTLIGHT_DONE_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function resetSpotlightTourCompleted(): void {
  try {
    localStorage.removeItem(SPOTLIGHT_DONE_KEY);
  } catch {
    // ignore storage errors
  }
}

interface SpotlightStepSpec {
  id: string;
  selector: string;
  requiredRoute?: { hub: HubRouteId; route: RouteId; subTab?: string };
  preferredSide: 'right' | 'bottom' | 'top' | 'left';
  padding?: number;
  radius?: number;
  tag: string;
  title: string;
  description: string;
  clickPrompt?: string;
  advanceOnTargetClick?: boolean;
  blockTargetDefaultClick?: boolean;
  onAutoAdvanceNavigate?: () => void;
}

interface CutoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  preferredSide: 'right' | 'bottom' | 'top' | 'left';
}

interface PopoverPos {
  left: number;
  top: number;
  side: 'right' | 'bottom' | 'top' | 'left' | 'floating';
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number
): number {
  const ox = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const oy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  return ox * oy;
}

function computePopoverPosition(
  box: CutoutBox | null,
  cardW: number,
  cardH: number,
  preferredSide: 'right' | 'bottom' | 'top' | 'left'
): PopoverPos {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 12;
  const gap = 12;

  if (!box) {
    return {
      left: Math.max(margin, Math.round((vw - cardW) / 2)),
      top: Math.max(margin, Math.round((vh - cardH) / 2)),
      side: 'floating',
    };
  }

  const spaceRight = vw - (box.x + box.w) - margin;
  const spaceLeft = box.x - margin;
  const spaceBottom = vh - (box.y + box.h) - margin;
  const spaceTop = box.y - margin;

  const order: Array<'right' | 'bottom' | 'top' | 'left'> = [
    preferredSide,
    ...(['right', 'bottom', 'top', 'left'] as const).filter((s) => s !== preferredSide),
  ];

  const clampX = (v: number) => Math.max(margin, Math.min(Math.max(margin, vw - cardW - margin), Math.round(v)));
  const clampY = (v: number) => Math.max(margin, Math.min(Math.max(margin, vh - cardH - margin), Math.round(v)));

  const buildCandidate = (side: 'right' | 'bottom' | 'top' | 'left'): PopoverPos & { overlap: number; fits: boolean } => {
    let left = margin;
    let top = margin;
    let fits = false;
    if (side === 'right') {
      left = clampX(box.x + box.w + gap);
      top = clampY(box.y + box.h / 2 - cardH / 2);
      fits = spaceRight >= cardW + gap;
    } else if (side === 'left') {
      left = clampX(box.x - cardW - gap);
      top = clampY(box.y + box.h / 2 - cardH / 2);
      fits = spaceLeft >= cardW + gap;
    } else if (side === 'bottom') {
      left = clampX(box.x);
      top = clampY(box.y + box.h + gap);
      fits = spaceBottom >= cardH + gap;
    } else {
      left = clampX(box.x);
      top = clampY(box.y - cardH - gap);
      fits = spaceTop >= cardH + gap;
    }
    const overlap = rectsOverlap(left, top, cardW, cardH, box.x, box.y, box.w, box.h);
    return { left, top, side, overlap, fits };
  };

  const candidates = order.map(buildCandidate);
  const cleanFit = candidates.find((c) => c.fits && c.overlap === 0);
  if (cleanFit) {
    return { left: cleanFit.left, top: cleanFit.top, side: cleanFit.side };
  }
  const zeroOverlap = candidates.find((c) => c.overlap === 0);
  if (zeroOverlap) {
    return { left: zeroOverlap.left, top: zeroOverlap.top, side: zeroOverlap.side };
  }
  candidates.sort((a, b) => a.overlap - b.overlap);
  return { left: candidates[0].left, top: candidates[0].top, side: candidates[0].side };
}

function measureElementCutout(
  el: HTMLElement,
  step: SpotlightStepSpec,
  curVw: number,
  curVh: number
): CutoutBox | null {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const pad = step.padding ?? 6;
  const x = Math.max(4, Math.min(curVw - 32, Math.round(r.left - pad)));
  const y = Math.max(4, Math.min(curVh - 32, Math.round(r.top - pad)));
  let right = Math.min(curVw - 4, Math.round(r.right + pad));
  const bottom = Math.min(curVh - 4, Math.round(r.bottom + pad));
  const aside = el.closest('aside');
  if (aside) {
    const ar = aside.getBoundingClientRect();
    const maxRight = Math.max(x + 24, Math.round(ar.right - 2));
    if (right > maxRight) right = maxRight;
  }
  const w = Math.max(24, right - x);
  const h = Math.max(24, bottom - y);
  return {
    x,
    y,
    w,
    h,
    radius: step.radius ?? 12,
    preferredSide: step.preferredSide,
  };
}

function measureStepCutoutNow(step: SpotlightStepSpec | undefined): CutoutBox | null {
  if (!step || typeof document === 'undefined' || typeof window === 'undefined') return null;
  const el = document.querySelector<HTMLElement>(step.selector);
  if (!el) return null;
  return measureElementCutout(el, step, window.innerWidth, window.innerHeight);
}

interface SpotlightTourProps {
  open: boolean;
  onClose: () => void;
  meta: ConsoleMeta | null;
  currentRoute: HubRouteId;
  currentSubTab?: string;
  onNavigate: (r: RouteId, subTab?: string) => void;
  onEnsureSidebarExpanded?: () => void;
}

export function SpotlightTour(props: SpotlightTourProps) {
  if (!props.open || typeof document === 'undefined') return null;
  return <SpotlightTourSession {...props} />;
}

function SpotlightTourSession({
  onClose,
  meta,
  currentRoute,
  currentSubTab,
  onNavigate,
}: SpotlightTourProps) {
  const { t } = useI18n();
  const { push } = useToast();
  const maskId = useId();
  const onCloseRef = useRef(onClose);
  const pushRef = useRef(push);
  const tRef = useRef(t);
  onCloseRef.current = onClose;
  pushRef.current = push;
  tRef.current = t;

  const hasAi = meta?.features.ai_agent !== false;
  const isCommunity = meta?.edition === 'community';
  const isDemo = Boolean(meta?.features.demo_mode);
  const isPro = meta?.edition === 'pro';

  const steps = useMemo<SpotlightStepSpec[]>(() => {
    const list: SpotlightStepSpec[] = [
      {
        id: 'heartbeat',
        selector: '[data-tour="sidebar-heartbeat"]',
        preferredSide: 'right',
        padding: 4,
        radius: 14,
        tag: isCommunity ? t('环境自检', 'Env Check') : t('基础水电', 'Core Services'),
        title: isCommunity
          ? t('先看左下角「环境探针」', 'Start with "Env Probes" at Bottom-Left')
          : t('先看左下角「水电心跳」', 'Start with "Service Heartbeat" at Bottom-Left'),
        description: isDemo
          ? t(
              '每次开跑前瞄一眼这里：本机环境探针状态一目了然（当前演示站为纯前端模拟数据）。平时点卡片可进入「服务监控」查看详细自检。',
              'Glance here before every run: local probe health is visible at a glance (this live demo uses frontend mock data). Click the card anytime to open Services for full diagnostics.'
            )
          : isCommunity
            ? t(
                '每次开跑前瞄一眼这里：Python、Playwright 与 Chrome 探针亮绿灯代表本机环境就绪。平时点卡片可进入「服务监控」查看完整体检。',
                'Glance here before every run: green lights for Python, Playwright, and Chrome mean your local runtime is ready. Click the card anytime to open Services for full diagnostics.'
              )
            : isPro
              ? t(
                  '每次开跑前瞄一眼这里：邮箱源与代理池亮绿灯代表基础设施已就绪。若遇到降级或离线，可进入服务监控排查连通状态。',
                  'Glance here before every run: green lights for mail sources and proxy pool mean core services are ready. If degraded or offline, open Services to troubleshoot connectivity.'
                )
              : t(
                  '每次开跑前瞄一眼这里：邮箱中枢与代理矩阵亮绿灯代表水电已通。若遇到离线，平时点这张卡片就能进入服务监控一键拉起。',
                  'Glance here before every run: green lights for MailHub and Proxy Matrix mean core services are ready. If anything goes offline, click this card to open Services and start it with one click.'
                ),
        clickPrompt: t('点击「下一步」，我带你去配置邮箱与代理', 'Click "Next" to configure mail sources and proxies'),
        blockTargetDefaultClick: true,
      },
      {
        id: 'click-settings',
        selector: '[data-tour="nav-settings"]',
        preferredSide: 'right',
        padding: 4,
        radius: 10,
        tag: t('跟着我点', 'Click Along'),
        title: t('请点击高亮的「系统设置」', 'Click the Highlighted "Settings" Item'),
        description: t(
          '直接用鼠标点击左侧亮着的「系统设置」菜单，带你去确认接码邮箱与全局代理出口。',
          'Click the highlighted "Settings" menu on the left to review your verification mail source and global proxy egress.'
        ),
        clickPrompt: t('直接点击左侧亮起菜单自动进入下一步', 'Click the highlighted menu on the left to advance automatically'),
        advanceOnTargetClick: true,
        onAutoAdvanceNavigate: () => onNavigate('settings', 'config'),
      },
      {
        id: 'fill-settings',
        selector: '[data-tour="settings-mail-proxy"]',
        requiredRoute: { hub: 'settings', route: 'settings', subTab: 'config' },
        preferredSide: 'bottom',
        padding: 6,
        radius: 14,
        tag: t('参数配置', 'Configuration'),
        title: t('在这里配置代理模式与接码源', 'Configure Proxy Mode & Mail Source Here'),
        description: isCommunity
          ? t(
              '这块亮起的面板可以直接操作：选择代理出口模式（内置代理池 / 直连 / 单代理）与邮箱接码源（内置邮箱池 / 免费临时邮 / 单账号 IMAP），改完点右上角「保存配置」落盘 config.json。',
              'This highlighted panel is live: choose a proxy mode (Built-in Pool / Direct / Single Proxy) and mail source (Built-in Mail Pool / Temp Mail / Single IMAP), then click "Save Config" at top-right to persist config.json.'
            )
          : isPro
            ? t(
                '这块亮起的面板现在可以直接操作：选择本地多端口代理池或动态住宅网关，配置邮箱接码源（MailHub / Cloudflare 企业域 / IMAP / 临时邮箱），改完点右上角「保存配置」。',
                'This highlighted panel is live: pick a local multi-port proxy pool or residential gateway, configure your mail source (MailHub / Cloudflare domain / IMAP / Temp Mail), then click "Save Config" at top-right.'
              )
            : t(
                '这块亮起的面板现在完全可以直接操作：选择代理池/住宅节点，填好接码服务地址（默认优先使用 Outlook / Hotmail / iCloud 公共邮箱），改完点右上角「保存配置」。',
                'This highlighted panel is live: pick a proxy pool or residential node, set the mail service URL (public Outlook / Hotmail / iCloud mailboxes are prioritized by default), then click "Save Config" at top-right.'
              ),
      },
      {
        id: 'click-proxies',
        selector: '[data-tour="nav-proxies"]',
        preferredSide: 'right',
        padding: 4,
        radius: 10,
        tag: t('跟着我点', 'Click Along'),
        title: t('请点击高亮的「代理池」', 'Click the Highlighted "Proxy Pool" Item'),
        description: isCommunity
          ? t(
              '接下来点击左侧亮着的「代理池」菜单，既可导入静态/住宅代理，也能一键检测当前出口 IP 纯净度。',
              'Next, click the highlighted "Proxy Pool" item on the left to import static/residential proxies and score your current exit IP purity.'
            )
          : t(
              '接下来点击左侧亮着的「代理池」菜单，带你去给出口 IP 做纯净度打分。',
              'Next, click the highlighted "Proxy Pool" item on the left to run an exit IP purity score check.'
            ),
        clickPrompt: t('直接点击左侧亮起菜单自动进入下一步', 'Click the highlighted menu on the left to advance automatically'),
        advanceOnTargetClick: true,
        onAutoAdvanceNavigate: () => onNavigate('proxies', 'nodes'),
      },
      {
        id: 'score-proxy',
        selector: '[data-tour="proxies-score-card"]',
        requiredRoute: { hub: 'proxies', route: 'proxies', subTab: 'nodes' },
        preferredSide: 'right',
        padding: 6,
        radius: 14,
        tag: t('防风控必测', 'Anti-Bot Check'),
        title: t('一键检测当前出口 IP 纯净度', 'Check Current Exit IP Purity in One Click'),
        description: t(
          '跑高风控目标站前，直接点高亮卡片里的「检测打分」（或「一键检测当前出口 IP」），确认拿到 S/A 级住宅纯净分再开跑。你现在就可以点一下试试！',
          'Before targeting strict anti-bot sites, click "Score IP" (or "Check Current Exit IP") inside the highlighted card to verify an S/A residential purity grade. You can try clicking it right now!'
        ),
      },
    ];

    if (hasAi) {
      list.push(
        {
          id: 'click-ai-engine',
          selector: '[data-tour="nav-ai-config"]',
          preferredSide: 'right',
          padding: 4,
          radius: 10,
          tag: t('跟着我点', 'Click Along'),
          title: t('请点击高亮的「AI 引擎」', 'Click the Highlighted "AI Engine" Item'),
          description: t(
            '再点一下左侧亮着的「AI 引擎」，去挂载你的大模型 API Key。',
            'Click the highlighted "AI Engine" menu on the left to connect your LLM API key.'
          ),
          clickPrompt: t('直接点击左侧亮起菜单自动进入下一步', 'Click the highlighted menu on the left to advance automatically'),
          advanceOnTargetClick: true,
          onAutoAdvanceNavigate: () => onNavigate('ai-config', 'profiles'),
        },
        {
          id: 'add-llm-key',
          selector: '[data-tour="ai-engine-actions"]',
          requiredRoute: { hub: 'ai-config', route: 'ai-config', subTab: 'profiles' },
          preferredSide: 'bottom',
          padding: 6,
          radius: 12,
          tag: t('挂载模型', 'Model Setup'),
          title: isCommunity
            ? t('配置 OpenAI 兼容模型接口与 Key', 'Configure OpenAI-Compatible Endpoint & Key')
            : t('点击「新建供应商」填入模型 Key', 'Click "New Provider" to Add Your Model Key'),
          description: isCommunity
            ? t(
                '点高亮区的「+ 新建供应商」（或下方卡片的编辑图标）填入 OpenAI / DeepSeek 兼容接口与 API Key。点开抽屉时向导会自动让出视野，关掉抽屉后继续！',
                'Click "+ New Provider" in the highlighted area (or edit a card below) to enter your OpenAI / DeepSeek-compatible endpoint and API key. The tour automatically yields while a drawer is open and resumes when you close it.'
              )
            : isPro
              ? t(
                  '点高亮区的「+ 新建供应商」填入 OpenAI / Claude / DeepSeek Key。你现在点开抽屉时向导会自动让出视野，关掉抽屉后继续！',
                  'Click "+ New Provider" in the highlighted area to add an OpenAI / Claude / DeepSeek key. The tour automatically yields while the drawer is open and resumes once you close it.'
                )
              : t(
                  '点高亮区的「+ 新建供应商」（或从网关导入）填入 OpenAI / Claude / DeepSeek Key。你现在点开抽屉时向导会自动让出视野，关掉抽屉后继续！',
                  'Click "+ New Provider" (or import from gateway) to add an OpenAI / Claude / DeepSeek key. The tour automatically yields while the drawer is open and resumes once you close it.'
                ),
        },
        {
          id: 'click-agent-chat',
          selector: '[data-tour="nav-agent"]',
          preferredSide: 'right',
          padding: 4,
          radius: 10,
          tag: t('跟着我点', 'Click Along'),
          title: t('最后点击左上角的「AI 对话」', 'Finally, Click "AI Chat" at Top-Left'),
          description: t(
            '点进「AI 对话」，看怎么一句话让 AI 全自动探测并跑通新目标站。',
            'Open "AI Chat" to see how a single prompt lets the AI probe and automate a new target site end to end.'
          ),
          clickPrompt: t('直接点击左侧亮起菜单进入收官步', 'Click the highlighted menu on the left for the final step'),
          advanceOnTargetClick: true,
          onAutoAdvanceNavigate: () => onNavigate('agent'),
        },
        {
          id: 'agent-composer',
          selector: '[data-tour="agent-composer"]',
          requiredRoute: { hub: 'agent', route: 'agent' },
          preferredSide: 'top',
          padding: 6,
          radius: 14,
          tag: t('全自动破局', 'Full Automation'),
          title: t('把目标网址发在这里，全自动开跑！', 'Send a Target URL Here to Start Automatically'),
          description: isDemo
            ? t(
                '现在就可以在下方输入框发送任意虚拟示例网址（如「探测 https://demo.example.com/signup 并试跑 1 号」），实时体验流式 Markdown 排版与可折叠工具调用流！',
                'Try sending any sample URL below (e.g., "Probe https://demo.example.com/signup and run 1 test account") to experience live streaming Markdown and collapsible tool call traces.'
              )
            : isCommunity
              ? t(
                  '环境与模型准备就绪！遇到新目标站时，在下方发送网址（如「探测并编写 https://demo.example.com/signup 适配器」），单线程 AI 会自动嗅探表单、编写适配器并试跑 1 号，产物自动归入「账号资产」。',
                  'Runtime and model are ready! Send a new target URL below (e.g., "Probe and write an adapter for https://demo.example.com/signup"). The single-thread AI inspects forms, generates an adapter, runs a 1-account smoke test, and saves credentials to Assets.'
                )
              : isPro
                ? t(
                    '水电与模型都准备就绪！以后遇到任何新站，直接在高亮输入框发送网址（如「探测并编写 https://demo.example.com/signup 适配器」），AI 就会自动探测接口、写好适配器并单并发试跑，产出的有效 Key 自动归入「账号资产」。',
                    'Services and models are ready! Send any new target URL in the highlighted input (e.g., "Probe and write an adapter for https://demo.example.com/signup"). The AI probes endpoints, builds the adapter, verifies a single run, and saves valid keys to Assets.'
                  )
                : t(
                    '水电与模型都认识完了！以后遇到任何新站，直接在高亮输入框发送网址（如「探测并派生 https://demo.example.com/signup」），AI 就会自动抓包、写脚本并单并发试跑，产出的有效 Key 自动归入「账号资产」。',
                    'Everything is set up! Send any new target URL in the highlighted input (e.g., "Probe and scaffold https://demo.example.com/signup"). The AI captures requests, scaffolds the script, verifies a single run, and saves valid keys to Assets.'
                  ),
        }
      );
    } else {
      list.push(
        {
          id: 'click-fleet',
          selector: '[data-tour="nav-fleet"]',
          preferredSide: 'right',
          padding: 4,
          radius: 10,
          tag: t('跟着我点', 'Click Along'),
          title: t('点击左侧高亮的「站点任务」', 'Click the Highlighted "Fleet" Item'),
          description: t(
            '基础环境全部认识完毕！点击进入「站点任务」工作台。',
            'Core checks complete! Click to enter the "Fleet" workspace.'
          ),
          clickPrompt: t('直接点击左侧亮起菜单进入收官步', 'Click the highlighted menu on the left for the final step'),
          advanceOnTargetClick: true,
          onAutoAdvanceNavigate: () => onNavigate('fleet', 'projects'),
        },
        {
          id: 'fleet-projects',
          selector: '[data-tour="fleet-main"]',
          requiredRoute: { hub: 'fleet', route: 'fleet', subTab: 'projects' },
          preferredSide: 'top',
          padding: 6,
          radius: 14,
          tag: t('收官一步', 'Final Step'),
          title: t('选择站点并以单并发 (-c 1) 启动试跑', 'Pick a Site and Start a Single-Concurrency (-c 1) Trial'),
          description: t(
            '在这里选择任意站点点击「启动」，建议先以单并发 (-c 1) 试跑验证，产出的有效账号与 API Key 会自动归入「账号资产」。',
            'Choose any site here and click "Launch". Start with single concurrency (-c 1) to verify first; valid accounts and API keys are automatically collected in Assets.'
          ),
        }
      );
    }

    return list;
  }, [hasAi, isCommunity, isDemo, isPro, onNavigate, t]);

  const [stepIdx, setStepIdx] = useState(0);
  const [box, setBox] = useState<CutoutBox | null>(() => measureStepCutoutNow(steps[0]));
  const [animateMove, setAnimateMove] = useState(false);
  const [externalDialogOpen, setExternalDialogOpen] = useState(false);
  const [viewport, setViewport] = useState<{ vw: number; vh: number }>(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 1920,
    vh: typeof window !== 'undefined' ? window.innerHeight : 1080,
  }));
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardSize, setCardSize] = useState<{ w: number; h: number }>({ w: 348, h: 244 });

  const prevStepIdxRef = useRef(0);
  const boxRef = useRef<CutoutBox | null>(box);
  const hasLockedBoxRef = useRef(Boolean(box));
  const pendingStepGlideRef = useRef(false);
  const stepAnimTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (stepAnimTimerRef.current !== null) {
        window.clearTimeout(stepAnimTimerRef.current);
      }
    };
  }, []);

  const activeStep = steps[Math.min(stepIdx, steps.length - 1)] || null;

  // Enable smooth step-to-step glide ONLY when stepIdx changes after initial lock;
  // initial open / sidebar expansion / resize / scroll stay 1:1 instant (transition: none) with zero chase lag.
  useLayoutEffect(() => {
    if (stepIdx !== prevStepIdxRef.current) {
      prevStepIdxRef.current = stepIdx;
      if (hasLockedBoxRef.current) {
        pendingStepGlideRef.current = true;
        setAnimateMove(true);
        if (stepAnimTimerRef.current !== null) {
          window.clearTimeout(stepAnimTimerRef.current);
        }
        stepAnimTimerRef.current = window.setTimeout(() => {
          stepAnimTimerRef.current = null;
          pendingStepGlideRef.current = false;
          setAnimateMove(false);
        }, 480);
      }
    }
  }, [stepIdx]);

  // Ensure BOTH required hub AND subTab are active when jumping to a step
  useEffect(() => {
    if (!activeStep?.requiredRoute) return;
    const needHub = currentRoute !== activeStep.requiredRoute.hub;
    const needSub = Boolean(activeStep.requiredRoute.subTab && currentSubTab !== activeStep.requiredRoute.subTab);
    if (needHub || needSub) {
      onNavigate(activeStep.requiredRoute.route, activeStep.requiredRoute.subTab);
    }
  }, [activeStep, currentRoute, currentSubTab, onNavigate]);

  // Detect ONLY active true modal dialogs/drawers, ignoring closing dialogs (pointer-events-none)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const checkDialogs = () => {
      const otherDialogs = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][aria-modal="true"]:not([data-tour-popover="true"])'
        )
      ).filter((el) => !el.classList.contains('pointer-events-none'));
      setExternalDialogOpen(otherDialogs.length > 0);
    };
    checkDialogs();
    const mo = new MutationObserver(checkDialogs);
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'role', 'class'],
    });
    return () => mo.disconnect();
  }, []);

  const finishTour = useCallback((completed: boolean) => {
    markSpotlightTourCompleted();
    onCloseRef.current();
    if (completed) {
      pushRef.current(
        tRef.current(
          '实操向导已完成！随时可点顶栏「向导」重温',
          'Walkthrough completed! Click "Tour" in the top bar anytime to replay.'
        ),
        'success'
      );
    }
  }, []);

  // Participate in global LIFO Escape stack so inner SelectMenu / SlashMenu / CommandPalette close BEFORE the tour
  useOverlayEscape(!externalDialogOpen, () => finishTour(false));

  const syncBackRouteForIndex = useCallback(
    (targetIdx: number) => {
      for (let i = targetIdx; i >= 0; i -= 1) {
        const req = steps[i]?.requiredRoute;
        if (req) {
          onNavigate(req.route, req.subTab);
          return;
        }
      }
      if (currentRoute !== 'dashboard') {
        onNavigate('dashboard');
      }
    },
    [steps, currentRoute, onNavigate]
  );

  const goToPrev = useCallback(() => {
    if (stepIdx <= 0) return;
    const targetIdx = Math.max(0, stepIdx - 1);
    syncBackRouteForIndex(targetIdx);
    setStepIdx(targetIdx);
  }, [stepIdx, syncBackRouteForIndex]);

  // ArrowRight / ArrowLeft navigation + Tab focus containment within cutout & tour card
  useEffect(() => {
    if (externalDialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowRight') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        if (stepIdx < steps.length - 1) {
          activeStep?.onAutoAdvanceNavigate?.();
          setStepIdx((i) => Math.min(steps.length - 1, i + 1));
        }
      } else if (e.key === 'ArrowLeft') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        goToPrev();
      } else if (e.key === 'Tab' && activeStep) {
        const selector =
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const targetRoot = document.querySelector<HTMLElement>(activeStep.selector);
        const cardRoot = cardRef.current;
        const focusables: HTMLElement[] = [];
        if (targetRoot) {
          if (targetRoot.matches(selector)) focusables.push(targetRoot);
          targetRoot.querySelectorAll<HTMLElement>(selector).forEach((el) => {
            if (el.offsetParent !== null) focusables.push(el);
          });
        }
        if (cardRoot) {
          cardRoot.querySelectorAll<HTMLElement>(selector).forEach((el) => {
            if (el.offsetParent !== null) focusables.push(el);
          });
        }
        if (focusables.length === 0) return;
        const curIdx = focusables.indexOf(document.activeElement as HTMLElement);
        if (curIdx === -1) {
          e.preventDefault();
          focusables[0].focus();
        } else if (!e.shiftKey && curIdx === focusables.length - 1) {
          e.preventDefault();
          focusables[0].focus();
        } else if (e.shiftKey && curIdx === 0) {
          e.preventDefault();
          focusables[focusables.length - 1].focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [externalDialogOpen, stepIdx, steps.length, activeStep, goToPrev]);

  // Measure real card dimensions synchronously before paint + track ResizeObserver changes
  useLayoutEffect(() => {
    if (externalDialogOpen) return;
    const node = cardRef.current;
    if (!node) return;
    const updateSize = () => {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const nextW = Math.round(r.width);
        const nextH = Math.round(r.height);
        setCardSize((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
      }
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(node);
      return () => ro.disconnect();
    }
  }, [externalDialogOpen, stepIdx, activeStep]);

  // Synchronous pre-paint + event-driven target measurement (0ms first-frame lock, 0% CPU idle after 340ms settle)
  useLayoutEffect(() => {
    if (externalDialogOpen || !activeStep || typeof document === 'undefined') return;

    let rafId: number | null = null;
    let settleRafId: number | null = null;
    let missingTimer: number | null = null;
    let advanceTimer: number | null = null;
    let boundEl: HTMLElement | null = null;
    let targetRo: ResizeObserver | null = null;
    let disposed = false;

    const onTargetClick = (e: MouseEvent) => {
      if (activeStep.blockTargetDefaultClick) {
        e.preventDefault();
        e.stopPropagation();
        if (stepIdx < steps.length - 1) {
          setStepIdx((cur) => Math.min(steps.length - 1, cur + 1));
        }
        return;
      }
      if (!activeStep.advanceOnTargetClick) return;
      if (activeStep.onAutoAdvanceNavigate) {
        e.preventDefault();
        e.stopPropagation();
        activeStep.onAutoAdvanceNavigate();
        if (stepIdx < steps.length - 1) {
          setStepIdx((cur) => (cur === stepIdx ? cur + 1 : cur));
        } else {
          finishTour(true);
        }
        return;
      }
      if (advanceTimer !== null) window.clearTimeout(advanceTimer);
      advanceTimer = window.setTimeout(() => {
        advanceTimer = null;
        if (disposed) return;
        if (stepIdx < steps.length - 1) {
          setStepIdx((cur) => (cur === stepIdx ? cur + 1 : cur));
        } else {
          finishTour(true);
        }
      }, 30);
    };

    const measureNow = () => {
      if (disposed) return;
      const curVw = window.innerWidth;
      const curVh = window.innerHeight;
      setViewport((prev) => (prev.vw === curVw && prev.vh === curVh ? prev : { vw: curVw, vh: curVh }));

      const el = document.querySelector<HTMLElement>(activeStep.selector);
      if (el !== boundEl) {
        if (boundEl) boundEl.removeEventListener('click', onTargetClick, true);
        if (targetRo) {
          targetRo.disconnect();
          targetRo = null;
        }
        boundEl = el;
        if (boundEl && (activeStep.advanceOnTargetClick || activeStep.blockTargetDefaultClick)) {
          boundEl.addEventListener('click', onTargetClick, true);
        }
        if (boundEl) {
          boundEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          if (typeof ResizeObserver !== 'undefined') {
            targetRo = new ResizeObserver(() => scheduleMeasure());
            targetRo.observe(boundEl);
          }
        }
      }

      if (el) {
        if (missingTimer !== null) {
          window.clearTimeout(missingTimer);
          missingTimer = null;
        }
        const next = measureElementCutout(el, activeStep, curVw, curVh);
        if (next) {
          const prev = boxRef.current;
          const isSame =
            prev &&
            prev.x === next.x &&
            prev.y === next.y &&
            prev.w === next.w &&
            prev.h === next.h &&
            prev.radius === next.radius &&
            prev.preferredSide === next.preferredSide;
          hasLockedBoxRef.current = true;
          if (!isSame) {
            boxRef.current = next;
            setBox(next);
            if (pendingStepGlideRef.current) {
              pendingStepGlideRef.current = false;
              if (stepAnimTimerRef.current !== null) {
                window.clearTimeout(stepAnimTimerRef.current);
              }
              stepAnimTimerRef.current = window.setTimeout(() => {
                stepAnimTimerRef.current = null;
                setAnimateMove(false);
              }, 270);
            }
          }
        }
      } else if (missingTimer === null) {
        // Grace period for Suspense lazy chunks so spotlight never flashes full-screen black mid-transition
        missingTimer = window.setTimeout(() => {
          missingTimer = null;
          if (!disposed && !document.querySelector<HTMLElement>(activeStep.selector)) {
            boxRef.current = null;
            setBox(null);
          }
        }, 900);
      }
    };

    const scheduleMeasure = () => {
      if (disposed || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureNow();
      });
    };

    measureNow();

    // Short 340ms settle window (matches 280ms sidebar expansion + 60ms margin) with 1:1 tracking, then 0% CPU idle
    const settleUntil = performance.now() + 340;
    const settleTick = () => {
      if (disposed) return;
      measureNow();
      if (performance.now() < settleUntil) {
        settleRafId = window.requestAnimationFrame(settleTick);
      } else {
        settleRafId = null;
      }
    };
    settleRafId = window.requestAnimationFrame(settleTick);

    const mo = new MutationObserver(() => scheduleMeasure());
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', scheduleMeasure);
    window.addEventListener('scroll', scheduleMeasure, true);

    return () => {
      disposed = true;
      mo.disconnect();
      if (targetRo) targetRo.disconnect();
      if (missingTimer !== null) window.clearTimeout(missingTimer);
      if (advanceTimer !== null) window.clearTimeout(advanceTimer);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleRafId !== null) window.cancelAnimationFrame(settleRafId);
      if (boundEl) boundEl.removeEventListener('click', onTargetClick, true);
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('scroll', scheduleMeasure, true);
    };
  }, [externalDialogOpen, activeStep, stepIdx, steps.length, currentRoute, currentSubTab, finishTour]);

  if (!activeStep || typeof document === 'undefined') return null;

  const cardPos = computePopoverPosition(
    box,
    cardSize.w || 348,
    cardSize.h || (activeStep.clickPrompt ? 248 : 212),
    box ? box.preferredSide : activeStep.preferredSide
  );

  // When user clicked "+ 新建供应商" and opened a true modal drawer/dialog, yield the dark mask so they can operate freely
  if (externalDialogOpen) {
    return createPortal(
      <div
        data-tour-popover="true"
        className="fixed bottom-4 left-4 z-[85] flex items-center gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs text-[var(--text-primary)] shadow-2xl"
      >
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
        <span>
          {t(
            `向导已自动让出弹窗视野（第 ${stepIdx + 1}/${steps.length} 步）· 操作完关闭弹窗即可继续`,
            `Tour paused for dialog (Step ${stepIdx + 1}/${steps.length}) · Close the dialog to continue`
          )}
        </span>
        <button
          type="button"
          onClick={() => finishTour(false)}
          className="ml-1 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          title={t('退出向导', 'Exit tour')}
          aria-label={t('退出向导', 'Exit tour')}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>,
      document.body
    );
  }

  const { vw, vh } = viewport;
  const isLast = stepIdx === steps.length - 1;

  const handleNext = () => {
    if (isLast) {
      finishTour(true);
      return;
    }
    activeStep.onAutoAdvanceNavigate?.();
    setStepIdx((i) => Math.min(steps.length - 1, i + 1));
  };

  const maskHoleStyle = box
    ? ({
        x: `${box.x}px`,
        y: `${box.y}px`,
        width: `${box.w}px`,
        height: `${box.h}px`,
        rx: `${box.radius}px`,
        ry: `${box.radius}px`,
        transition: animateMove
          ? 'x 240ms cubic-bezier(0.22, 1, 0.36, 1), y 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1), rx 180ms ease, ry 180ms ease'
          : 'none',
      } as CSSProperties)
    : undefined;

  return createPortal(
    <>
      {/* 4 块环绕遮挡盾：屏蔽周围灰暗区的误触，100% 放行中间亮起镂空区的真实鼠标点击与输入 */}
      {box ? (
        <>
          <div
            aria-hidden="true"
            style={{ left: 0, top: 0, width: vw, height: Math.max(0, box.y) }}
            className="fixed z-[68]"
          />
          <div
            aria-hidden="true"
            style={{
              left: 0,
              top: box.y + box.h,
              width: vw,
              height: Math.max(0, vh - (box.y + box.h)),
            }}
            className="fixed z-[68]"
          />
          <div
            aria-hidden="true"
            style={{ left: 0, top: box.y, width: Math.max(0, box.x), height: box.h }}
            className="fixed z-[68]"
          />
          <div
            aria-hidden="true"
            style={{
              left: box.x + box.w,
              top: box.y,
              width: Math.max(0, vw - (box.x + box.w)),
              height: box.h,
            }}
            className="fixed z-[68]"
          />

          {/* 轻量 SVG 矢量遮罩：精确视窗尺寸单次绘制，彻底替代 9999px 巨型 box-shadow 重绘 */}
          <svg
            aria-hidden="true"
            width={vw}
            height={vh}
            viewBox={`0 0 ${vw} ${vh}`}
            className="pointer-events-none fixed inset-0 z-[68]"
          >
            <defs>
              <mask id={maskId}>
                <rect x={0} y={0} width={vw} height={vh} fill="white" />
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.w}
                  height={box.h}
                  rx={box.radius}
                  ry={box.radius}
                  fill="black"
                  style={maskHoleStyle}
                />
              </mask>
            </defs>
            <rect x={0} y={0} width={vw} height={vh} fill="rgba(5, 6, 10, 0.76)" mask={`url(#${maskId})`} />
          </svg>

          {/* 聚光灯高亮描边环：GPU transform 定位，首次瞬时落位，切步 240ms 丝滑滑移 */}
          <div
            aria-hidden="true"
            data-tour-spotlight="true"
            style={{
              left: 0,
              top: 0,
              transform: `translate3d(${box.x}px, ${box.y}px, 0)`,
              width: box.w,
              height: box.h,
              borderRadius: box.radius,
              boxShadow: '0 0 0 2px var(--accent-solid), 0 0 20px rgba(0, 0, 0, 0.45)',
              transition: animateMove
                ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 180ms ease'
                : 'none',
              willChange: animateMove ? 'transform, width, height' : 'auto',
            }}
            className="pointer-events-none fixed z-[69]"
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[68] bg-black/75 transition-opacity duration-200"
        />
      )}

      {/* 悬浮分步实操引导卡（GPU translate3d 合成层位移动画，首帧零滞后） */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-label={t('实操引导向导', 'Interactive Walkthrough Tour')}
        data-tour-popover="true"
        style={{
          left: 0,
          top: 0,
          transform: `translate3d(${cardPos.left}px, ${cardPos.top}px, 0)`,
          transition: animateMove ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
          willChange: animateMove ? 'transform' : 'auto',
        }}
        className="fixed z-[70] w-[348px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl"
      >
        {/* 顶栏进度与跳过 */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 items-center rounded-md bg-[var(--accent-soft)] px-1.5 font-mono text-[11px] font-semibold text-[var(--accent-text)]">
              {stepIdx + 1} / {steps.length}
            </span>
            <Badge tone={activeStep.advanceOnTargetClick ? 'amber' : 'neutral'} className="px-1.5 py-0 text-[10.5px]">
              {activeStep.tag}
            </Badge>
          </div>

          <button
            type="button"
            onClick={() => finishTour(false)}
            title={t('跳过向导（随时可点顶栏「向导」重开）', 'Skip tour (reopen anytime via "Tour" in the top bar)')}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>{t('跳过', 'Skip')}</span>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* 正文说明 */}
        <div className="space-y-2 px-4 py-3.5">
          <h3 className="text-[14px] font-semibold leading-snug text-[var(--text-primary)]">
            {activeStep.title}
          </h3>
          <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            {activeStep.description}
          </p>

          {activeStep.clickPrompt && (
            <div
              className={cn(
                'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium',
                activeStep.advanceOnTargetClick
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-mantle)] text-[var(--text-secondary)]'
              )}
            >
              <MousePointerClick className="h-3.5 w-3.5 shrink-0" />
              <span>{activeStep.clickPrompt}</span>
            </div>
          )}

          {isLast && meta?.edition === 'community' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
              <span>{t('交流反馈 / 多并发 Pro 版', 'Community / Multi-Concurrency Pro')}</span>
              <div className="flex items-center gap-2 font-medium">
                <button
                  type="button"
                  onClick={() => {
                    void copyText('1130324020').then((ok) => {
                      if (ok) push(t('已复制开发者 QQ 群号：1130324020', 'Copied developer QQ group ID: 1130324020'), 'success');
                    });
                  }}
                  className="font-mono text-[var(--accent-text)] hover:underline cursor-pointer"
                  title={t('点击复制 QQ 群号', 'Click to copy QQ group ID')}
                >
                  {t('QQ群 1130324020', 'QQ Group 1130324020')}
                </button>
                <span className="opacity-35">·</span>
                <a
                  href="https://discord.gg/USnVJ9YQX"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[var(--text-primary)]"
                >
                  Discord
                </a>
              </div>
            </div>
          )}
        </div>

        {/* 底部步进点与上下步按钮 */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-mantle)]/70 px-4 py-2.5">
          {/* 圆点进度指示器 */}
          <div className="flex items-center gap-1">
            {steps.map((s, idx) => (
              <span
                key={s.id}
                className={cn(
                  'h-1.5 rounded-full transition-all duration-200',
                  idx === stepIdx
                    ? 'w-4 bg-[var(--accent-solid)]'
                    : idx < stepIdx
                      ? 'w-1.5 bg-emerald-500/70'
                      : 'w-1.5 bg-[var(--border-strong)]'
                )}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <Button variant="secondary" size="sm" className="h-7 px-2.5 text-xs" onClick={goToPrev}>
                <ArrowLeft className="h-3 w-3" />
                <span>{t('上一步', 'Back')}</span>
              </Button>
            )}

            <Button variant="primary" size="sm" className="h-7 px-3 text-xs" onClick={handleNext}>
              {isLast ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>{t('完成向导', 'Finish Tour')}</span>
                </>
              ) : (
                <>
                  <span>{activeStep.advanceOnTargetClick ? t('替我点 →', 'Click for me →') : t('下一步', 'Next')}</span>
                  {!activeStep.advanceOnTargetClick && <ArrowRight className="h-3 w-3" />}
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
