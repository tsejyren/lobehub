'use client';

import { ActionIcon, DropdownMenu, Flexbox, Icon, Input, Text } from '@lobehub/ui';
import { Button, createModal, Switch } from '@lobehub/ui/base-ui';
import { Radio } from 'antd';
import { createStaticStyles, cssVar } from 'antd-style';
import { t as i18nT } from 'i18next';
import { MoreHorizontalIcon, PencilIcon, Trash2Icon, ZapIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { agentQuotaService } from '@/services/agentQuota';

const styles = createStaticStyles(({ css }) => ({
  hint: css`
    font-size: 12px;
    color: ${cssVar.colorTextTertiary};
  `,
  routing: css`
    margin-inline-start: 26px;
    padding-block: 6px;
    padding-inline: 10px;
    border-radius: ${cssVar.borderRadius};

    font-size: 12px;
    color: ${cssVar.colorTextSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  row: css`
    padding-block: 6px;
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
type QuotaWindow = Awaited<ReturnType<typeof agentQuotaService.getWindows>>[number];

const clampPercent = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

const weeklyLeftOf = (windows: QuotaWindow[]): number | undefined => {
  const wk = windows.find((w) => w.limitKind === 'weekly_all');
  if (!wk) return undefined;
  const used = wk.lastUtilization ?? wk.peakUtilization;
  return used == null ? undefined : clampPercent(100 - used);
};

const accountName = (a: Account) => a.label || a.email || a.externalAccountId;

// ── edit-account sub-modal ───────────────────────────────────────────────────
interface EditFormRef {
  getLabel: () => string;
}
const EditAccountForm = ({
  ref,
  account,
}: { account: Account } & { ref?: React.RefObject<EditFormRef | null> }) => {
  const { t } = useTranslation('chat');
  const [label, setLabel] = useState(account.label ?? '');
  useImperativeHandle(ref, () => ({ getLabel: () => label }), [label]);
  return (
    <Flexbox gap={6}>
      <Text className={styles.hint}>{t('heteroAgent.claudeQuota.manage.labelField')}</Text>
      <Input
        placeholder={account.email || t('heteroAgent.claudeQuota.manage.labelPlaceholder')}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
    </Flexbox>
  );
};
EditAccountForm.displayName = 'EditAccountForm';

const openEditAccount = (account: Account, onSaved: () => void) => {
  const ref: { current: EditFormRef | null } = { current: null };
  const modal = createModal({
    content: <EditAccountForm account={account} ref={ref} />,
    footer: (
      <Flexbox horizontal gap={8} justify={'flex-end'} style={{ width: '100%' }}>
        <Button onClick={() => modal.close()}>{i18nT('cancel', { ns: 'common' })}</Button>
        <Button
          type={'primary'}
          onClick={async () => {
            await agentQuotaService.updateAccount(account.id, {
              label: ref.current?.getLabel().trim() || undefined,
            });
            modal.close();
            onSaved();
          }}
        >
          {i18nT('save', { ns: 'common' })}
        </Button>
      </Flexbox>
    ),
    title: i18nT('heteroAgent.claudeQuota.manage.editTitle', { ns: 'chat' }),
    width: 400,
  });
  modal.open();
};

// ── account-pool manager ─────────────────────────────────────────────────────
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
        const w = await agentQuotaService.getWindows(a.id).catch(() => [] as QuotaWindow[]);
        return [a.id, weeklyLeftOf(w)] as const;
      }),
    );
    setWeeklyById(Object.fromEntries(entries));

    if (binds.some((b) => b.role === 'pinned')) setAutoPickId(null);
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
  const selected = pinnedId ?? 'auto';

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

  const select = useCallback(
    (value: string) =>
      run(async () => {
        if (value === 'auto') {
          if (pinnedId) await agentQuotaService.bindAccount(agentId, pinnedId, 'pool');
          return;
        }
        if (!bindings.some((b) => b.accountId === value)) {
          await agentQuotaService.bindAccount(agentId, value, 'pool');
        }
        await agentQuotaService.switchAccount(agentId, value);
      }),
    [agentId, bindings, pinnedId, run],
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
    <Radio.Group
      style={{ width: '100%' }}
      value={selected}
      onChange={(e) => void select(e.target.value as string)}
    >
      <Flexbox gap={2}>
        {/* Auto balance is the first option in the pool, not a separate toggle */}
        <Flexbox className={styles.row} gap={4}>
          <Radio disabled={busy} value={'auto'}>
            <Text style={{ fontSize: 13 }}>{t('heteroAgent.claudeQuota.manage.modeAuto')}</Text>
          </Radio>
          {selected === 'auto' && (
            <Flexbox horizontal align={'center'} className={styles.routing} gap={6}>
              <Icon icon={ZapIcon} size={14} />
              {autoAccount
                ? t('heteroAgent.claudeQuota.manage.autoRoutingTo', {
                    account: accountName(autoAccount),
                  })
                : t('heteroAgent.claudeQuota.manage.autoNoAccount')}
            </Flexbox>
          )}
        </Flexbox>

        {accounts.map((a) => {
          const role = roleOf(a.id);
          const inRotation = role === 'pinned' || role === 'pool';
          const weekly = weeklyById[a.id];
          const items = [
            {
              icon: <Icon icon={PencilIcon} />,
              key: 'edit',
              label: t('heteroAgent.claudeQuota.manage.edit'),
              onClick: () => openEditAccount(a, () => void load()),
            },
            { type: 'divider' as const },
            {
              danger: true,
              disabled: !bindingOf(a.id),
              icon: <Icon icon={Trash2Icon} />,
              key: 'remove',
              label: t('heteroAgent.claudeQuota.manage.remove'),
              onClick: () => void remove(a.id),
            },
          ];

          return (
            <Flexbox
              horizontal
              align={'center'}
              className={styles.row}
              data-off={!inRotation}
              gap={8}
              key={a.id}
            >
              <Radio disabled={busy || !inRotation} value={a.id} />
              <Flexbox flex={1} gap={0} style={{ minWidth: 0 }}>
                <Flexbox horizontal align={'center'} gap={6} style={{ minWidth: 0 }}>
                  <Text ellipsis style={{ fontSize: 13 }}>
                    {accountName(a)}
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
              <Switch
                checked={inRotation}
                disabled={busy}
                size={'small'}
                onChange={(v) => void setRotation(a.id, v)}
              />
              <DropdownMenu items={items} placement={'bottomRight'}>
                <ActionIcon
                  icon={MoreHorizontalIcon}
                  size={'small'}
                  title={t('heteroAgent.claudeQuota.manage.more')}
                />
              </DropdownMenu>
            </Flexbox>
          );
        })}

        {accounts.length === 0 && (
          <Text className={styles.hint}>{t('heteroAgent.claudeQuota.manage.empty')}</Text>
        )}

        <Text className={styles.hint} style={{ marginBlockStart: 4 }}>
          {t('heteroAgent.claudeQuota.manage.addHint')}
        </Text>
      </Flexbox>
    </Radio.Group>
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
