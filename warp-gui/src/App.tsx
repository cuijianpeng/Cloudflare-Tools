import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Badge,
  Banner,
  Button,
  Card,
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

export default function App() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [proxyInput, setProxyInput] = useState('');
  const [proto, setProto] = useState<'auto' | 'awg' | 'masque-h2' | 'wg'>('auto');
  const [sample, setSample] = useState('5');
  const [maxNodes, setMaxNodes] = useState('8');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [copied, setCopied] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const appendLog = (line: string) => {
    setLogs((prev) => [...prev.slice(-300), line]);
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
      appendLog('[Browser Preview] Tauri runtime not detected. Launch via Tauri to run native commands.');
      return;
    }
    const unlistenPromise = listen<string>('warp-log', (event) => {
      appendLog(event.payload);
    });
    return () => {
      unlistenPromise.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const handlePrepare = async () => {
    setError(null);
    setBusy('prepare');
    try {
      const s = await invoke<AppStatus>('prepare_warpscout');
      setStatus(s);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleRegister = async (forceFresh = false) => {
    setError(null);
    setBusy('register');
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
    }
  };

  const handleScan = async () => {
    setError(null);
    setScanResult(null);
    setBusy('scan');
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
      });
      setScanResult(res);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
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

  const handleCopyYaml = async () => {
    if (!scanResult?.yamlContent) return;
    await navigator.clipboard.writeText(scanResult.yamlContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <main style={{ maxWidth: 960, margin: '0 auto', padding: '20px 24px' }}>
      <Stack direction="vertical" gap={4}>
        <Stack direction="horizontal" align="center" justify="between" wrap="wrap" gap={3}>
          <Stack direction="vertical" gap={1}>
            <Heading level={2}>Cloudflare WARP Node Scanner</Heading>
            <Text size="sm" color="secondary">
              Cross-platform WARP MASQUE-H2 / AWG Scanner &amp; Mihomo Config Generator (Astryx + Tauri)
            </Text>
          </Stack>
          <Stack direction="horizontal" gap={2} align="center">
            <Badge label={status ? `${status.os} / ${status.arch}` : 'Preview'} />
            <Badge
              label={status?.warpscoutReady ? `warpscout ${status.warpscoutVersion}` : 'warpscout 未安装'}
              variant={status?.warpscoutReady ? 'success' : 'neutral'}
            />
            <Badge
              label={status?.accountReady ? 'WARP 账号就绪' : '未注册账号'}
              variant={status?.accountReady ? 'success' : 'warning'}
            />
          </Stack>
        </Stack>

        {error && (
          <Banner
            status="error"
            title="操作失败"
            description={error}
          />
        )}

        <Card>
          <Stack direction="vertical" gap={3}>
            <Heading level={4}>扫描与注册配置</Heading>

            <Stack direction="horizontal" gap={3} wrap="wrap" align="end">
              <div style={{ flex: '2 1 260px' }}>
                <TextInput
                  label="注册代理（留空自动检测系统代理）"
                  value={proxyInput}
                  onChange={setProxyInput}
                  placeholder="http://127.0.0.1:7897"
                />
              </div>

              <Stack direction="vertical" gap={1} style={{ flex: '1 1 160px' }}>
                <Text size="sm">扫描协议</Text>
                <select
                  value={proto}
                  onChange={(e) => setProto(e.target.value as 'auto' | 'awg' | 'masque-h2' | 'wg')}
                  style={{
                    height: 36,
                    borderRadius: 8,
                    padding: '0 10px',
                    border: '1px solid var(--color-border-primary, #ccc)',
                    background: 'transparent',
                    color: 'inherit',
                  }}
                >
                  <option value="auto">自动 (MASQUE-H2 → AWG)</option>
                  <option value="awg">AWG (AmneziaWG，推荐)</option>
                  <option value="masque-h2">MASQUE-H2</option>
                  <option value="wg">WireGuard (WG)</option>
                </select>
              </Stack>

              <div style={{ width: 110 }}>
                <TextInput label="每段抽样 (-n)" value={sample} onChange={setSample} placeholder="5" />
              </div>

              <div style={{ width: 110 }}>
                <TextInput label="导出节点数" value={maxNodes} onChange={setMaxNodes} placeholder="8" />
              </div>
            </Stack>

            <Stack direction="horizontal" gap={2} wrap="wrap">
              <Button
                label={busy === 'scan' ? '正在扫描...' : '一键扫描并生成配置'}
                variant="primary"
                isLoading={busy === 'scan'}
                isDisabled={busy !== null || !isTauri}
                onClick={handleScan}
              />
              <Button
                label={busy === 'prepare' ? '下载中...' : '准备 warpscout'}
                variant="secondary"
                isLoading={busy === 'prepare'}
                isDisabled={busy !== null || !isTauri}
                onClick={handlePrepare}
              />
              <Button
                label={busy === 'register' ? '注册中...' : '重新注册 WARP 账号'}
                variant="secondary"
                isLoading={busy === 'register'}
                isDisabled={busy !== null || !isTauri}
                onClick={() => handleRegister(true)}
              />
              <Button
                label="打开配置目录"
                variant="ghost"
                isDisabled={!isTauri}
                onClick={handleOpenDir}
              />
            </Stack>
          </Stack>
        </Card>

        {scanResult && (
          <Card>
            <Stack direction="vertical" gap={3}>
              <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
                <Stack direction="horizontal" gap={2} align="center">
                  <Heading level={4}>可用节点（共 {scanResult.totalWorking} 个，已选前 {scanResult.selected.length} 个）</Heading>
                  <Badge label={scanResult.protocol.toUpperCase()} variant="blue" />
                </Stack>
                <Stack direction="horizontal" gap={2}>
                  <Button
                    label={copied ? '已复制 YAML' : '复制 Mihomo YAML'}
                    variant="secondary"
                    size="sm"
                    onClick={handleCopyYaml}
                  />
                  <Button
                    label="打开所在目录"
                    variant="ghost"
                    size="sm"
                    onClick={handleOpenDir}
                  />
                </Stack>
              </Stack>

              <Text size="sm" color="secondary">
                已导出至：{scanResult.outputPath}
              </Text>

              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--color-border-primary, #ddd)' }}>
                    <th style={{ padding: '6px 8px' }}>#</th>
                    <th style={{ padding: '6px 8px' }}>Endpoint</th>
                    <th style={{ padding: '6px 8px' }}>Ping</th>
                    <th style={{ padding: '6px 8px' }}>Node</th>
                    <th style={{ padding: '6px 8px' }}>Location</th>
                  </tr>
                </thead>
                <tbody>
                  {scanResult.selected.map((item, idx) => (
                    <tr key={item.endpoint} style={{ borderBottom: '1px solid var(--color-border-secondary, #eee)' }}>
                      <td style={{ padding: '6px 8px' }}>{idx + 1}</td>
                      <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{item.endpoint}</td>
                      <td style={{ padding: '6px 8px' }}>{item.pingText}</td>
                      <td style={{ padding: '6px 8px' }}>{item.node}</td>
                      <td style={{ padding: '6px 8px' }}>{item.location}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <CodeBlock code={scanResult.yamlContent} language="yaml" />
            </Stack>
          </Card>
        )}

        <Card>
          <Stack direction="vertical" gap={2}>
            <Stack direction="horizontal" justify="between" align="center">
              <Heading level={4}>实时日志</Heading>
              <Button label="清空日志" variant="ghost" size="sm" onClick={() => setLogs([])} />
            </Stack>
            <pre
              style={{
                margin: 0,
                padding: 12,
                borderRadius: 8,
                background: 'var(--color-bg-secondary, rgba(128,128,128,0.1))',
                maxHeight: 240,
                overflowY: 'auto',
                fontSize: 12,
                lineHeight: 1.5,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
              }}
            >
              {logs.length > 0 ? logs.join('\n') : '等待操作...'}
              <div ref={logEndRef} />
            </pre>
          </Stack>
        </Card>
      </Stack>
    </main>
  );
}
