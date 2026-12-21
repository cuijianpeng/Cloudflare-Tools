import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Badge,
  Banner,
  Button,
  CodeBlock,
  Heading,
  Stack,
  Text,
  TextInput,
} from '@astryxdesign/core';

interface AppStatus {
  os: string;
  arch: string;
  dataDir: string;
  outputPath: string;
  warpscoutReady: boolean;
  warpscoutVersion: string;
  accountReady: boolean;
  zeroTrustReady: boolean;
  detectedProxy: string | null;
}

interface EndpointItem {
  endpoint: string;
  pingMs: number | null;
  pingText: string;
  seenAs: string;
  node: string;
  location: string;
}

interface ScanResult {
  protocol: string;
  totalWorking: number;
  selected: EndpointItem[];
  outputPath: string;
  yamlContent: string;
}

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const NODE_ZH: Record<string, string> = {
  LAX: '美国洛杉矶',
  SJC: '美国圣何塞',
  SEA: '美国西雅图',
  ORD: '美国芝加哥',
  EWR: '美国纽约',
  JFK: '美国纽约',
  IAD: '美国华盛顿',
  DFW: '美国达拉斯',
  MIA: '美国迈阿密',
  ATL: '美国亚特兰大',
  NRT: '日本东京',
  HND: '日本东京',
  KIX: '日本大阪',
  HKG: '中国香港',
  SIN: '新加坡',
  TPE: '中国台湾',
  ICN: '韩国首尔',
  FRA: '德国法兰克福',
  LHR: '英国伦敦',
  AMS: '荷兰阿姆斯特丹',
  CDG: '法国巴黎',
  SYD: '澳大利亚悉尼',
  YYZ: '加拿大多伦多',
  YVR: '加拿大温哥华',
};

const COUNTRY_ZH: Record<string, string> = {
  CN: '中国',
  US: '美国',
  JP: '日本',
  HK: '香港',
  SG: '新加坡',
  TW: '台湾',
  KR: '韩国',
  DE: '德国',
  GB: '英国',
  NL: '荷兰',
  FR: '法国',
  AU: '澳大利亚',
  CA: '加拿大',
};

const PROTO_OPTIONS: { value: 'auto' | 'masque' | 'awg' | 'wg'; label: string }[] = [
  { value: 'auto', label: '自动回退' },
  { value: 'masque', label: 'MASQUE (QUIC)' },
  { value: 'awg', label: 'AWG' },
  { value: 'wg', label: 'WireGuard' },
];

const ACCOUNT_OPTIONS: { value: 'warp' | 'zero-trust'; label: string }[] = [
  { value: 'warp', label: '普通 WARP' },
  { value: 'zero-trust', label: 'Zero Trust' },
];

const SAMPLE_OPTIONS = ['3', '5', '10', '15', '20', '30', '50'].map((v) => ({ value: v, label: v }));
const MAX_NODE_OPTIONS = ['4', '6', '8', '12', '16'].map((v) => ({ value: v, label: v }));

interface SelectFieldProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}

function SelectField<T extends string>({ label, value, options, disabled, onChange }: SelectFieldProps<T>) {
  return (
    <label className="warp-field">
      <span className="warp-field-label">{label}</span>
      <span className="warp-select-wrap">
        <select
          className="warp-select"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as T)}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <span className="warp-select-arrow" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </span>
    </label>
  );
}

function pingVariant(pingMs: number | null): 'success' | 'warning' | 'error' | 'neutral' {
  if (pingMs === null) return 'neutral';
  if (pingMs < 150) return 'success';
  if (pingMs <= 260) return 'warning';
  return 'error';
}

function pingColor(pingMs: number | null): string {
  if (pingMs === null) return '#94a3b8';
  if (pingMs < 150) return '#10b981';
  if (pingMs <= 260) return '#f59e0b';
  return '#ef4444';
}

function pingBarWidth(pingMs: number | null): string {
  if (pingMs === null) return '15%';
  const pct = Math.max(12, Math.min(100, Math.round(100 - (pingMs / 350) * 80)));
  return `${pct}%`;
}

function IconRadar() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19.07 4.93A10 10 0 0 0 6.99 3.34" />
      <path d="M4 6h.01" />
      <path d="M2.29 9.62A10 10 0 1 0 21.31 8.35" />
      <path d="M16.24 7.76A6 6 0 1 0 8.23 16.67" />
      <path d="M12 18h.01" />
      <path d="M17.99 11.66A6 6 0 0 1 15.77 16.67" />
      <circle cx="12" cy="12" r="2" />
      <path d="m13.41 10.59 5.66-5.66" />
    </svg>
  );
}

function IconBolt() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

function IconGlobe() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
      <path d="M2 12h20" />
    </svg>
  );
}

function IconShield() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
    </svg>
  );
}

function IconServer() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="20" height="8" x="2" y="2" rx="2" ry="2" />
      <rect width="20" height="8" x="2" y="14" rx="2" ry="2" />
      <line x1="6" x2="6.01" y1="6" y2="6" />
      <line x1="6" x2="6.01" y1="18" y2="18" />
    </svg>
  );
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = window.localStorage.getItem('warp-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore storage errors
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [activeTab, setActiveTab] = useState<'nodes' | 'yaml' | 'logs'>('nodes');
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [accountMode, setAccountMode] = useState<'warp' | 'zero-trust'>('warp');
  const [ztTeam, setZtTeam] = useState('');
  const [ztJwt, setZtJwt] = useState('');
  const [showZtForm, setShowZtForm] = useState(false);
  const [showManualToken, setShowManualToken] = useState(false);
  const [proxyInput, setProxyInput] = useState('');
  const [proto, setProto] = useState<'auto' | 'masque' | 'awg' | 'wg'>('masque');
  const [sample, setSample] = useState('5');
  const [maxNodes, setMaxNodes] = useState('8');
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ current: number; total: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('warp-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const appendLog = (line: string) => {
    setLogs((prev) => [...prev.slice(-400), line]);
    const match = line.match(/^\s*(\d+)\/(\d+)\s*$/);
    if (match) {
      setProgress({
        current: Number(match[1]),
        total: Number(match[2]),
        label: `正在测速节点 ${match[1]} / ${match[2]}`,
      });
    } else if (line.includes('Phase 1:')) {
      setProgress({ current: 10, total: 100, label: '阶段 1：探测可用端口...' });
    } else if (line.includes('Phase 2:')) {
      setProgress((prev) => prev ?? { current: 20, total: 100, label: '阶段 2：验证真实隧道连通性...' });
    }
  };

  const refreshStatus = async () => {
    if (!isTauri) return;
    try {
      const s = await invoke<AppStatus>('get_status');
      setStatus(s);
      if (!proxyInput && s.detectedProxy) {
        setProxyInput(s.detectedProxy);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    refreshStatus();
    if (!isTauri) {
      appendLog('[Browser Preview] 非 Tauri 环境，仅预览界面。');
      return;
    }
    const unlistenLog = listen<string>('warp-log', (event) => {
      appendLog(event.payload);
    });
    const unlistenZtDone = listen<AppStatus>('zt-login-done', (event) => {
      setStatus(event.payload);
      setShowZtForm(false);
      setShowManualToken(false);
      setBusy(null);
      setProgress(null);
      setError(null);
    });
    const unlistenZtErr = listen<string>('zt-login-error', (event) => {
      setError(event.payload);
      setBusy(null);
      setProgress(null);
    });
    return () => {
      unlistenLog.then((fn) => fn());
      unlistenZtDone.then((fn) => fn());
      unlistenZtErr.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab === 'logs') {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, activeTab]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
        copyTimerRef.current = null;
      }, 1800);
    } catch (e) {
      setError(`复制失败: ${String(e)}`);
    }
  };

  const handleRegister = async (forceFresh = false) => {
    setError(null);
    setBusy('register');
    setProgress({ current: 40, total: 100, label: '正在注册 WARP 账号...' });
    setActiveTab('logs');
    try {
      const s = await invoke<AppStatus>('register_account', {
        proxy: proxyInput.trim() || null,
        forceFresh,
      });
      setStatus(s);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const handleRegisterZeroTrust = async () => {
    setError(null);
    setBusy('zt-register');
    setProgress({ current: 45, total: 100, label: '正在注册 Zero Trust 设备...' });
    setActiveTab('logs');
    try {
      const s = await invoke<AppStatus>('register_zero_trust', {
        jwt: ztJwt.trim(),
        proxy: proxyInput.trim() || null,
      });
      setStatus(s);
      setZtJwt('');
      setShowZtForm(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const handleScan = async () => {
    if (accountMode === 'zero-trust' && !status?.zeroTrustReady) {
      setError('请先在左侧绑定 Zero Trust 设备，或切换回普通 WARP。');
      setShowZtForm(true);
      return;
    }
    setError(null);
    setBusy('scan');
    setProgress({ current: 5, total: 100, label: '初始化扫描任务...' });
    setActiveTab('logs');
    try {
      if (!status?.warpscoutReady) {
        const s = await invoke<AppStatus>('prepare_warpscout');
        setStatus(s);
      }
      if (!status?.accountReady) {
        const s = await invoke<AppStatus>('register_account', {
          proxy: proxyInput.trim() || null,
          forceFresh: false,
        });
        setStatus(s);
      }
      const res = await invoke<ScanResult>('scan_endpoints', {
        proto,
        sample: Math.max(1, Math.min(50, Number(sample) || 5)),
        maxNodes: Math.max(1, Math.min(16, Number(maxNodes) || 8)),
        useZeroTrust: accountMode === 'zero-trust',
      });
      setScanResult(res);
      setActiveTab('nodes');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const handleOpenDir = async () => {
    if (!isTauri) return;
    try {
      await invoke('open_data_dir');
    } catch (e) {
      setError(String(e));
    }
  };

  const bestEndpoint = scanResult?.selected[0] ?? null;
  const progressPct =
    progress && progress.total > 0 ? Math.max(6, Math.min(100, Math.round((progress.current / progress.total) * 100))) : 0;

  const step1Done = Boolean(status?.warpscoutReady);
  const step2Done = accountMode === 'zero-trust' ? Boolean(status?.zeroTrustReady) : Boolean(status?.accountReady);
  const step3Done = Boolean(scanResult);
  const step1State = step1Done ? 'done' : 'active';
  const step2State = step2Done ? 'done' : step1Done ? 'active' : 'pending';
  const step3State = step3Done ? 'done' : step1Done && step2Done ? 'active' : 'pending';

  return (
    <div className="warp-shell">
      {/* Left Sidebar: Brand + Stepper + Controls */}
      <aside className="warp-sidebar">
        <div className="warp-brand">
          <div className="warp-brand-left">
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #0f172a, #1e3a8a)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 10px rgba(15, 23, 42, 0.25)',
                flexShrink: 0,
                overflow: 'hidden',
              }}
            >
              <svg width="40" height="40" viewBox="0 0 64 64" fill="none">
                <circle cx="32" cy="32" r="27" stroke="#f97316" strokeOpacity="0.4" strokeWidth="2.6" />
                <circle cx="32" cy="32" r="20" stroke="#f97316" strokeOpacity="0.7" strokeWidth="2.8" />
                <circle cx="32" cy="32" r="14.5" fill="#f97316" />
                <polygon points="35,19 24,34 32,34 29,45 40,30 32,30" fill="#ffffff" />
                <circle cx="50" cy="13" r="3.4" fill="#ffffff" />
              </svg>
            </div>
            <div style={{ minWidth: 0 }}>
              <Heading level={4}>WARP 节点优选</Heading>
              <Text size="sm" color="secondary">
                {status ? `${status.os} / ${status.arch}` : '跨平台桌面端'}
              </Text>
            </div>
          </div>

          <div className="warp-brand-actions">
            <button
              type="button"
              className="warp-icon-btn"
              title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {theme === 'dark' ? (
                  <>
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                  </>
                ) : (
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                )}
              </svg>
            </button>
            <button
              type="button"
              className="warp-icon-btn"
              title="打开配置目录"
              disabled={!isTauri}
              onClick={handleOpenDir}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
              </svg>
            </button>
            <button
              type="button"
              className="warp-icon-btn"
              title="重置 WARP 账号"
              disabled={busy !== null || !isTauri}
              onClick={() => handleRegister(true)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          </div>
        </div>

        {/* STEP 01: Account & Protocol */}
        <div className="warp-subpanel">
          <div className="warp-section-head">
            <Text size="sm">账号与协议</Text>
            <span className="warp-section-tag">STEP 01</span>
          </div>

          <SelectField
            label="账号模式"
            value={accountMode}
            options={ACCOUNT_OPTIONS}
            disabled={busy !== null}
            onChange={setAccountMode}
          />

          <SelectField
            label="连接协议"
            value={proto}
            options={PROTO_OPTIONS}
            disabled={busy !== null}
            onChange={setProto}
          />

          {accountMode === 'zero-trust' && (
            status?.zeroTrustReady && !showZtForm ? (
              <Stack direction="horizontal" justify="between" align="center" gap={2}>
                <Badge label="Zero Trust 已绑定" variant="success" />
                <Button label="重新绑定" variant="ghost" size="sm" onClick={() => setShowZtForm(true)} />
              </Stack>
            ) : (
              <Stack direction="vertical" gap={2}>
                <TextInput
                  label="团队名（登录后自动绑定）"
                  value={ztTeam}
                  onChange={setZtTeam}
                  placeholder="例如 myteam"
                />
                <Stack direction="horizontal" gap={2} wrap="wrap">
                  <Button
                    label="一键登录绑定"
                    variant="secondary"
                    size="sm"
                    isDisabled={busy !== null || !isTauri || !ztTeam.trim()}
                    onClick={() => {
                      setError(null);
                      invoke('login_zero_trust_window', {
                        team: ztTeam.trim(),
                        proxy: proxyInput.trim() || null,
                      }).catch((e) => setError(String(e)));
                    }}
                  />
                  <Button
                    label={showManualToken ? '收起' : '手动 Token'}
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowManualToken((v) => !v)}
                  />
                  {status?.zeroTrustReady && (
                    <Button label="取消" variant="ghost" size="sm" onClick={() => setShowZtForm(false)} />
                  )}
                </Stack>
                {showManualToken && (
                  <Stack direction="vertical" gap={2}>
                    <TextInput
                      label="粘贴 Token"
                      value={ztJwt}
                      onChange={setZtJwt}
                      placeholder="eyJ... 或整行 token=..."
                    />
                    <Button
                      label={busy === 'zt-register' ? '绑定中...' : '确认绑定'}
                      variant="secondary"
                      size="sm"
                      isLoading={busy === 'zt-register'}
                      isDisabled={busy !== null || !isTauri || !ztJwt.trim()}
                      onClick={handleRegisterZeroTrust}
                    />
                  </Stack>
                )}
              </Stack>
            )
          )}
        </div>

        {/* STEP 02: Parameters */}
        <div className="warp-subpanel">
          <div className="warp-section-head">
            <Text size="sm">扫描参数</Text>
            <span className="warp-section-tag">STEP 02</span>
          </div>
          <TextInput
            label="注册代理（留空自动读取）"
            value={proxyInput}
            onChange={setProxyInput}
            placeholder="http://127.0.0.1:7897"
          />
          <div className="warp-two-col">
            <SelectField
              label="抽样 (-n)"
              value={sample}
              options={SAMPLE_OPTIONS}
              disabled={busy !== null}
              onChange={setSample}
            />
            <SelectField
              label="导出数量"
              value={maxNodes}
              options={MAX_NODE_OPTIONS}
              disabled={busy !== null}
              onChange={setMaxNodes}
            />
          </div>
        </div>

        {/* Primary CTA */}
        <div className="warp-sidebar-footer">
          <button
            type="button"
            className="warp-primary-btn"
            disabled={busy !== null || !isTauri}
            onClick={handleScan}
          >
            <IconRadar />
            <span>{busy === 'scan' ? '正在优选扫描...' : '一键扫描并生成配置'}</span>
          </button>
        </div>
      </aside>

      {/* Right Main Workspace */}
      <main className="warp-main">
        {error && <Banner status="error" title="操作失败" description={error} />}

        {/* Horizontal 3-Step Stepper */}
        <div className="warp-stepper-h">
          <div className={`warp-step ${step1State}`}>
            <div className="warp-step-num">{step1Done ? '✓' : '1'}</div>
            <div>
              <div className="warp-step-title">准备核心引擎</div>
              <div className="warp-step-desc">
                {step1Done ? `warpscout ${status?.warpscoutVersion} 已就绪` : '自动下载 warpscout'}
              </div>
            </div>
          </div>

          <div className={`warp-step ${step2State}`}>
            <div className="warp-step-num">{step2Done ? '✓' : '2'}</div>
            <div>
              <div className="warp-step-title">
                {accountMode === 'zero-trust' ? 'Zero Trust 鉴权' : 'WARP 账号注册'}
              </div>
              <div className="warp-step-desc">
                {step2Done
                  ? accountMode === 'zero-trust'
                    ? '团队设备已绑定'
                    : '匿名凭证已就绪'
                  : accountMode === 'zero-trust'
                    ? '输入团队名一键登录'
                    : '扫描时自动注册'}
              </div>
            </div>
          </div>

          <div className={`warp-step ${step3State}`}>
            <div className="warp-step-num">{step3Done ? '✓' : '3'}</div>
            <div>
              <div className="warp-step-title">优选节点并导出</div>
              <div className="warp-step-desc">
                {busy === 'scan'
                  ? '正在测速优选...'
                  : step3Done
                    ? `已导出 ${scanResult?.selected.length} 个最优节点`
                    : '点击左侧按钮开始'}
              </div>
            </div>
          </div>
        </div>

        {/* 4 KPI Cards */}
        <div className="warp-kpi-grid">
          <div className="warp-kpi-card" style={{ '--kpi-accent': '#10b981' } as React.CSSProperties}>
            <div className="warp-kpi-label">
              <IconBolt />
              <span>最低延迟</span>
            </div>
            <div className="warp-kpi-value" style={{ color: bestEndpoint ? pingColor(bestEndpoint.pingMs) : 'var(--app-muted)' }}>
              {bestEndpoint ? bestEndpoint.pingText : '--'}
            </div>
          </div>

          <div className="warp-kpi-card" style={{ '--kpi-accent': '#3b82f6' } as React.CSSProperties}>
            <div className="warp-kpi-label">
              <IconServer />
              <span>可用节点</span>
            </div>
            <div className="warp-kpi-value" style={{ color: scanResult ? 'var(--accent-blue)' : 'var(--app-muted)' }}>
              {scanResult ? `${scanResult.selected.length} / ${scanResult.totalWorking}` : '--'}
            </div>
          </div>

          <div className="warp-kpi-card" style={{ '--kpi-accent': '#f38020' } as React.CSSProperties}>
            <div className="warp-kpi-label">
              <IconShield />
              <span>当前协议</span>
            </div>
            <div className="warp-kpi-value" style={{ color: 'var(--accent-orange)' }}>
              {(scanResult?.protocol ?? proto).toUpperCase()}
            </div>
          </div>

          <div className="warp-kpi-card" style={{ '--kpi-accent': '#8b5cf6' } as React.CSSProperties}>
            <div className="warp-kpi-label">
              <IconGlobe />
              <span>最优机房 / 识别</span>
            </div>
            <div className="warp-kpi-value" style={{ fontSize: 16, paddingTop: 4 }}>
              {bestEndpoint
                ? `${NODE_ZH[bestEndpoint.node] ?? bestEndpoint.node} · ${COUNTRY_ZH[bestEndpoint.seenAs] ?? bestEndpoint.seenAs}`
                : '--'}
            </div>
          </div>
        </div>

        {/* Live Progress Bar */}
        {progress && (
          <div className="warp-card" style={{ padding: '12px 16px' }}>
            <Stack direction="vertical" gap={1}>
              <Stack direction="horizontal" justify="between" align="center">
                <Stack direction="horizontal" gap={2} align="center">
                  <span className="warp-pulse-dot" />
                  <Text size="sm">{progress.label}</Text>
                </Stack>
                <Text size="sm" color="secondary">
                  {progressPct}%
                </Text>
              </Stack>
              <div className="warp-progress-wrap">
                <div className="warp-progress-bar" style={{ width: `${progressPct}%` }} />
              </div>
            </Stack>
          </div>
        )}

        {/* Tabbed Results Panel */}
        <div className="warp-card" style={{ flex: 1 }}>
          <Stack direction="vertical" gap={3}>
            <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
              <div className="warp-segmented">
                <button
                  type="button"
                  className={`warp-seg-btn ${activeTab === 'nodes' ? 'active' : ''}`}
                  onClick={() => setActiveTab('nodes')}
                >
                  可用节点 {scanResult ? `(${scanResult.selected.length}/${scanResult.totalWorking})` : ''}
                </button>
                <button
                  type="button"
                  className={`warp-seg-btn ${activeTab === 'yaml' ? 'active' : ''}`}
                  onClick={() => setActiveTab('yaml')}
                >
                  Mihomo YAML
                </button>
                <button
                  type="button"
                  className={`warp-seg-btn ${activeTab === 'logs' ? 'active' : ''}`}
                  onClick={() => setActiveTab('logs')}
                >
                  实时日志 {logs.length > 0 ? `(${logs.length})` : ''}
                </button>
              </div>

              {activeTab === 'nodes' && scanResult && (
                <Stack direction="horizontal" gap={2} align="center">
                  <Badge label={scanResult.protocol.toUpperCase()} variant="blue" />
                  <Button
                    label={copiedKey === 'yaml' ? '已复制 YAML' : '复制配置'}
                    variant="secondary"
                    size="sm"
                    onClick={() => copyText('yaml', scanResult.yamlContent)}
                  />
                </Stack>
              )}

              {activeTab === 'yaml' && scanResult && (
                <Button
                  label={copiedKey === 'yaml' ? '已复制 YAML' : '复制完整 YAML'}
                  variant="secondary"
                  size="sm"
                  onClick={() => copyText('yaml', scanResult.yamlContent)}
                />
              )}

              {activeTab === 'logs' && (
                <Button label="清空日志" variant="ghost" size="sm" onClick={() => setLogs([])} />
              )}
            </Stack>

            {/* Tab 1: Endpoints */}
            {activeTab === 'nodes' && (
              scanResult ? (
                <Stack direction="vertical" gap={2}>
                  <Text size="sm" color="secondary">
                    已导出至：{scanResult.outputPath}
                  </Text>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="warp-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>节点地址</th>
                          <th>延迟</th>
                          <th>机房位置</th>
                          <th>外部识别地区</th>
                          <th style={{ textAlign: 'right' }}>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scanResult.selected.map((item, idx) => (
                          <tr key={item.endpoint}>
                            <td>{idx + 1}</td>
                            <td style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}>
                              {item.endpoint}
                            </td>
                            <td>
                              <div className="warp-ping-cell">
                                <Badge label={item.pingText} variant={pingVariant(item.pingMs)} />
                                <div className="warp-ping-bar-bg">
                                  <div
                                    className="warp-ping-bar-fill"
                                    style={{
                                      width: pingBarWidth(item.pingMs),
                                      background: pingColor(item.pingMs),
                                    }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td>
                              {NODE_ZH[item.node] ? `${NODE_ZH[item.node]} (${item.node})` : `${item.node} ${item.location}`}
                            </td>
                            <td>
                              <Badge
                                label={COUNTRY_ZH[item.seenAs] ? `${COUNTRY_ZH[item.seenAs]} (${item.seenAs})` : item.seenAs}
                                variant={item.seenAs === 'CN' ? 'warning' : 'success'}
                              />
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <Button
                                label={copiedKey === item.endpoint ? '已复制' : '复制 IP'}
                                variant="ghost"
                                size="sm"
                                onClick={() => copyText(item.endpoint, item.endpoint)}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Stack>
              ) : (
                <div style={{ padding: '72px 16px', textAlign: 'center', color: 'var(--app-muted)' }}>
                  <Text size="sm" color="secondary">
                    点击左侧「一键扫描并生成配置」开始优选低延迟 WARP 节点
                  </Text>
                </div>
              )
            )}

            {/* Tab 2: YAML */}
            {activeTab === 'yaml' && (
              scanResult ? (
                <CodeBlock code={scanResult.yamlContent} language="yaml" />
              ) : (
                <div style={{ padding: '72px 16px', textAlign: 'center', color: 'var(--app-muted)' }}>
                  <Text size="sm" color="secondary">
                    扫描完成后将在此显示生成的 Mihomo YAML 配置
                  </Text>
                </div>
              )
            )}

            {/* Tab 3: Logs */}
            {activeTab === 'logs' && (
              <pre className="warp-log-box">
                {logs.length > 0 ? logs.join('\n') : '等待操作...'}
                <div ref={logEndRef} />
              </pre>
            )}
          </Stack>
        </div>
      </main>
    </div>
  );
}
