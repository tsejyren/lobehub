'use client';

import { ActionIcon, Flexbox, Icon, Text } from '@lobehub/ui';
import { createModal, Segmented, Switch } from '@lobehub/ui/base-ui';
import { createStaticStyles, cssVar } from 'antd-style';
import { t as i18nT } from 'i18next';
import { CircleDotIcon, CircleIcon, Trash2Icon, ZapIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { agentQuotaService } from '@/services/agentQuota';

const styles = createStaticStyles(({ css }) => ({
  banner: css`
    padding-block: 8px;
    padding-inline: 10px;
    border-radius: ${cssVar.borderRadius};

    font-size: 12px;
    color: ${cssVar.colorTextSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  hint: css`
    font-size: 12px;
    color: ${cssVar.colorTextTertiary};
  `,
  pick: css`
    cursor: pointer;
    flex: none;
    color: ${cssVar.colorTextQuaternary};

    &[data-picked='true'] {
      color: ${cssVar.colorPrimary};
    }

    &[data-disabled='true'] {
      cursor: not-allowed;
    }
  `,
  row: css`
    padding-block: 8px;
    padding-inline: 4px;
    border-radius: ${cssVar.borderRadius};

    &:hover {
      background: ${cssVar.colorFillQuaternary};
    }

    &[data-off='true'] {
      opacity: 0.5;
    }
  `,
}));

type Account = Awaited<ReturnType<typeof agentQuotaService.listAccounts>>[number];
type Binding = Awaited<ReturnType<typeof agentQuotaService.listBindings>>[number];
type Window = Awaited<ReturnType<typeof agentQuotaService.getWindows>>[number];

const clampPercent = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

const weeklyLeftOf = (windows: Window[]): number | undefined => {
  const wk = windows.find((w) => w.limitKind === 'weekly_all');
  if (!wk) return undefined;
  const used = wk.lastUtilization ?? wk.peakUtilization;
  return used == null ? undefined : clampPercent(100 - used);
};

const QuotaAccountManager = memo<{ agentId: string }>(({ agentId }) => {
  const { t } = useTranslation('chat');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [weeklyById, setWeeklyById] = useState<Record<string, number | undefined>>({});
  const [autoPickId, setAutoPickId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [accs, binds] = await Promise.all([
      agentQuotaService.listAccounts(),
      agentQuotaService.listBindings(agentId),
    ]);
    setAccounts(accs);
    setBindings(binds);

    const entries = await Promise.all(
      accs.map(async (a) => {
        const w = await agentQuotaService.getWindows(a.id).catch(() => [] as Window[]);
        return [a.id, weeklyLeftOf(w)] as const;
      }),
    );
    setWeeklyById(Object.fromEntries(entries));

    const hasPinned = binds.some((b) => b.role === 'pinned');
    if (hasPinned) setAutoPickId(null);
    else {
      const pick = await agentQuotaService.selectAccountForAgent(agentId).catch(() => null);
      setAutoPickId(pick?.accountId ?? null);
    }
  }, [agentId]);

  useEffect(() => {
    void load().catch(() => {});
  }, [load]);

  const roleOf = useCallback(
    (accountId: string) => bindings.find((b) => b.accountId === accountId)?.role,
    [bindings],
  );
  const bindingOf = useCallback(
    (accountId: string) => bindings.find((b) => b.accountId === accountId),
    [bindings],
  );
  const pinnedId = bindings.find((b) => b.role === 'pinned')?.accountId;
  const mode: 'auto' | 'manual' = pinnedId ? 'manual' : 'auto';

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await fn();
        await load();
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  // pin an account (binds to the pool first if it isn't a member yet)
  const pin = useCallback(
    (accountId: string) =>
      run(async () => {
        if (!bindings.some((b) => b.accountId === accountId)) {
          await agentQuotaService.bindAccount(agentId, accountId, 'pool');
        }
        await agentQuotaService.switchAccount(agentId, accountId);
      }),
    [agentId, bindings, run],
  );

  const setMode = useCallback(
    (next: 'auto' | 'manual') => {
      if (next === mode) return;
      if (next === 'auto') {
        // drop the pin → everyone in the pool is balanced
        if (pinnedId) void run(() => agentQuotaService.bindAccount(agentId, pinnedId, 'pool'));
      } else {
        // need one pinned: prefer the current auto pick, else first in-rotation account
        const target =
          autoPickId ?? bindings.find((b) => b.role === 'pool')?.accountId ?? accounts[0]?.id;
        if (target) void pin(target);
      }
    },
    [accounts, agentId, autoPickId, bindings, mode, pin, pinnedId, run],
  );

  const setRotation = useCallback(
    (accountId: string, inRotation: boolean) =>
      run(() =>
        agentQuotaService.bindAccount(agentId, accountId, inRotation ? 'pool' : 'disabled'),
      ),
    [agentId, run],
  );

  const remove = useCallback(
    (accountId: string) => {
      const b = bindingOf(accountId);
      if (!b) return;
      return run(() => agentQuotaService.unbindAccount(b.id));
    },
    [bindingOf, run],
  );

  const autoAccount = accounts.find((a) => a.id === autoPickId);

  return (
    <Flexbox gap={12}>
      <Flexbox gap={4}>
        <Segmented
          block
          disabled={busy}
          value={mode}
          options={[
            { label: t('heteroAgent.claudeQuota.manage.modeAuto'), value: 'auto' },
            { label: t('heteroAgent.claudeQuota.manage.modeManual'), value: 'manual' },
          ]}
          onChange={(v) => setMode(v as 'auto' | 'manual')}
        />
        <Text className={styles.hint}>
          {mode === 'auto'
            ? t('heteroAgent.claudeQuota.manage.modeAutoHint')
            : t('heteroAgent.claudeQuota.manage.modeManualHint')}
        </Text>
      </Flexbox>

      {mode === 'auto' && (
        <Flexbox horizontal align={'center'} className={styles.banner} gap={6}>
          <Icon icon={ZapIcon} size={14} />
          {autoAccount
            ? t('heteroAgent.claudeQuota.manage.autoRoutingTo', {
                account: autoAccount.label || autoAccount.email || autoAccount.externalAccountId,
              })
            : t('heteroAgent.claudeQuota.manage.autoNoAccount')}
        </Flexbox>
      )}

      <Flexbox gap={2}>
        {accounts.length === 0 && (
          <Text className={styles.hint}>{t('heteroAgent.claudeQuota.manage.empty')}</Text>
        )}
        {accounts.map((a) => {
          const role = roleOf(a.id);
          const inRotation = role === 'pinned' || role === 'pool';
          const isPinned = role === 'pinned';
          const isAutoPick = mode === 'auto' && a.id === autoPickId;
          const picked = isPinned || isAutoPick;
          const weekly = weeklyById[a.id];
          const canPick = mode === 'manual' && inRotation && !busy;

          return (
            <Flexbox
              horizontal
              align={'center'}
              className={styles.row}
              data-off={!inRotation}
              gap={10}
              key={a.id}
            >
              <Icon
                className={styles.pick}
                data-disabled={!canPick}
                data-picked={picked}
                icon={picked ? CircleDotIcon : CircleIcon}
                size={18}
                onClick={canPick ? () => void pin(a.id) : undefined}
              />

              <Flexbox flex={1} gap={0} style={{ minWidth: 0 }}>
                <Flexbox horizontal align={'center'} gap={6} style={{ minWidth: 0 }}>
                  <Text ellipsis style={{ fontSize: 13 }}>
                    {a.label || a.email || a.externalAccountId}
                  </Text>
                  {a.planTier && (
                    <Text style={{ flex: 'none', fontSize: 12 }} type={'secondary'}>
                      {a.planTier}
                    </Text>
                  )}
                </Flexbox>
                <Text style={{ fontSize: 12 }} type={'secondary'}>
                  {!inRotation
                    ? t('heteroAgent.claudeQuota.manage.disabled')
                    : weekly == null
                      ? '—'
                      : weekly === 0
                        ? t('heteroAgent.claudeQuota.manage.exhausted')
                        : t('heteroAgent.claudeQuota.manage.weeklyLeft', { percent: weekly })}
                </Text>
              </Flexbox>

              {picked && (
                <Text style={{ flex: 'none', fontSize: 12 }} type={'secondary'}>
                  {t('heteroAgent.claudeQuota.accountActive')}
                </Text>
              )}
              <Switch
                checked={inRotation}
                disabled={busy}
                size={'small'}
                onChange={(v) => void setRotation(a.id, v)}
              />
              {bindingOf(a.id) && (
                <ActionIcon
                  disabled={busy}
                  icon={Trash2Icon}
                  size={'small'}
                  title={t('heteroAgent.claudeQuota.manage.remove')}
                  onClick={() => void remove(a.id)}
                />
              )}
            </Flexbox>
          );
        })}
      </Flexbox>

      <Text className={styles.hint}>{t('heteroAgent.claudeQuota.manage.addHint')}</Text>
    </Flexbox>
  );
});

QuotaAccountManager.displayName = 'QuotaAccountManager';

export const createQuotaAccountManagerModal = (agentId: string) =>
  createModal({
    content: <QuotaAccountManager agentId={agentId} />,
    footer: null,
    title: i18nT('heteroAgent.claudeQuota.manage.title', { ns: 'chat' }),
    width: 460,
  });

export default QuotaAccountManager;
