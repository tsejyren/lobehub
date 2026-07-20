'use client';

import type { ClaudeCodeQuotaSnapshot } from '@lobechat/electron-client-ipc';
import { Flexbox, Text } from '@lobehub/ui';
import { Button } from '@lobehub/ui/base-ui';
import { createStaticStyles, cssVar } from 'antd-style';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAgentId } from '@/features/ChatInput/hooks/useAgentId';
import { agentQuotaService } from '@/services/agentQuota';

const styles = createStaticStyles(({ css }) => ({
  // Divider sits on the side facing the quota windows: below when the switcher
  // is on top of the panel, above when it trails the windows.
  bottom: css`
    padding-block-start: 8px;
    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  top: css`
    padding-block-end: 8px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
}));

type Account = Awaited<ReturnType<typeof agentQuotaService.listAccounts>>[number];
type Binding = Awaited<ReturnType<typeof agentQuotaService.listBindings>>[number];

/**
 * Account section of the Claude Code quota panel: lists the persisted provider
 * accounts and lets the user switch (pin) which account the current agent runs
 * on. Rendered above the quota windows (`placement="top"`) so the account —
 * the thing the user acts on — reads first.
 */
const QuotaAccountSwitcher = memo<{
  placement?: 'top' | 'bottom';
  snapshot: ClaudeCodeQuotaSnapshot;
}>(({ snapshot, placement = 'top' }) => {
  const { t } = useTranslation('chat');
  const agentId = useAgentId();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [accs, binds] = await Promise.all([
      agentQuotaService.listAccounts(),
      agentId ? agentQuotaService.listBindings(agentId) : Promise.resolve([] as Binding[]),
    ]);
    setAccounts(accs);
    setBindings(binds);
  }, [agentId]);

  // Ingestion now happens in ClaudeCodeQuotaMenu.fetchQuota (DB-first); the
  // switcher just reloads the persisted account list whenever the panel gets a
  // fresh snapshot (its `updatedAt` bumps after each refresh).
  useEffect(() => {
    void reload().catch(() => {});
  }, [snapshot.updatedAt, reload]);

  const pinnedId = bindings.find((b) => b.role === 'pinned')?.accountId;

  const handleSwitch = useCallback(
    async (accountId: string) => {
      if (!agentId) return;
      setBusy(true);
      try {
        if (!bindings.some((b) => b.accountId === accountId)) {
          await agentQuotaService.bindAccount(agentId, accountId, 'pool');
        }
        await agentQuotaService.switchAccount(agentId, accountId);
        await reload();
      } finally {
        setBusy(false);
      }
    },
    [agentId, bindings, reload],
  );

  if (accounts.length === 0) return null;

  return (
    <Flexbox className={placement === 'top' ? styles.top : styles.bottom} gap={4}>
      {accounts.map((a) => {
        const active = a.id === pinnedId;
        return (
          <Flexbox horizontal align="center" gap={8} justify="space-between" key={a.id}>
            <Flexbox horizontal align="center" gap={6} style={{ minWidth: 0 }}>
              <Text ellipsis style={{ fontSize: 12 }}>
                {a.label || a.email || a.externalAccountId}
              </Text>
              {a.planTier && (
                <Text style={{ flex: 'none', fontSize: 12 }} type="secondary">
                  {a.planTier}
                </Text>
              )}
            </Flexbox>
            {active ? (
              <Text style={{ flex: 'none', fontSize: 12 }} type="secondary">
                {t('heteroAgent.claudeQuota.accountActive')}
              </Text>
            ) : (
              <Button
                disabled={busy}
                size="small"
                style={{ flex: 'none' }}
                type="primary"
                onClick={() => void handleSwitch(a.id)}
              >
                {t('heteroAgent.claudeQuota.accountSwitch')}
              </Button>
            )}
          </Flexbox>
        );
      })}
    </Flexbox>
  );
});

QuotaAccountSwitcher.displayName = 'QuotaAccountSwitcher';

export default QuotaAccountSwitcher;
