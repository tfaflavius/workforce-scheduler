import { memo, useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Card,
  Chip,
  CircularProgress,
  InputAdornment,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  NotificationsActive as BellIcon,
  PhoneIphone as PhoneIcon,
  Search as SearchIcon,
  CheckCircle as OkIcon,
  Cancel as NoIcon,
  MarkEmailRead as ReadIcon,
} from '@mui/icons-material';
import { GradientHeader, EmptyState } from '../../components/common';
import {
  useGetPushOverviewQuery,
  useGetDeliveryLogQuery,
  type PushDeliveryStatus,
} from '../../store/api/notifications.api';
import { nameGradient } from '../../theme/brand';

const fmt = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

const PUSH_LABEL: Record<string, { label: string; color: 'success' | 'warning' | 'error' | 'default' }> = {
  SENT: { label: 'Trimisa pe telefon', color: 'success' },
  NO_DEVICE: { label: 'Fara push activat', color: 'warning' },
  FAILED: { label: 'Eroare la trimitere', color: 'error' },
  DISABLED: { label: 'Push oprit din setari', color: 'default' },
  OFF: { label: 'Push indisponibil', color: 'default' },
  SKIPPED: { label: 'Doar in aplicatie', color: 'default' },
};
const pushChip = (s: PushDeliveryStatus) => PUSH_LABEL[s || ''] || { label: 'Necunoscut', color: 'default' as const };

const Person = ({ name, sub }: { name: string; sub: string }) => (
  <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
    <Avatar sx={{ width: 34, height: 34, fontSize: '0.75rem', fontWeight: 700, color: '#fff', background: nameGradient(name) }}>
      {initials(name)}
    </Avatar>
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="body2" fontWeight={700} noWrap>
        {name}
      </Typography>
      <Typography variant="caption" color="text.secondary" noWrap component="div">
        {sub}
      </Typography>
    </Box>
  </Stack>
);

const Summary = ({ items }: { items: Array<{ label: string; value: number | string; color?: string }> }) => (
  <Box
    sx={{
      display: 'grid',
      gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: `repeat(${items.length}, 1fr)` },
      gap: 1.25,
      mb: 2,
    }}
  >
    {items.map((i) => (
      <Card key={i.label} sx={{ p: 1.5 }}>
        <Typography variant="h5" fontWeight={800} sx={{ color: i.color }}>
          {i.value}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {i.label}
        </Typography>
      </Card>
    ))}
  </Box>
);

const PushTab = () => {
  const { data, isLoading, isError } = useGetPushOverviewQuery();
  const [filter, setFilter] = useState<'ALL' | 'ON' | 'OFF'>('ALL');
  const [q, setQ] = useState('');
  const users = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.users || [])
      .filter((u) => (filter === 'ON' ? u.devices > 0 : filter === 'OFF' ? u.devices === 0 : true))
      .filter((u) => !s || u.name.toLowerCase().includes(s) || (u.department || '').toLowerCase().includes(s));
  }, [data, filter, q]);

  if (isLoading) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (isError || !data) return <Alert severity="error">Nu am putut incarca lista.</Alert>;

  return (
    <Box>
      <Summary
        items={[
          { label: 'Utilizatori', value: data.total },
          { label: 'Cu push activat', value: data.withPush, color: 'success.main' },
          { label: 'Fara push', value: data.total - data.withPush, color: 'warning.main' },
        ]}
      />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} sx={{ mb: 2 }}>
        <TextField
          size="small"
          placeholder="Cauta nume sau departament"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          sx={{ flex: 1 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        />
        <Stack direction="row" spacing={1}>
          {(
            [
              ['ALL', 'Toti'],
              ['ON', 'Cu push'],
              ['OFF', 'Fara push'],
            ] as const
          ).map(([k, l]) => (
            <Chip key={k} label={l} color={filter === k ? 'primary' : 'default'} onClick={() => setFilter(k)} sx={{ fontWeight: 600 }} />
          ))}
        </Stack>
      </Stack>
      {users.length === 0 ? (
        <EmptyState icon={<PhoneIcon />} title="Niciun utilizator" description="Nu exista utilizatori pentru filtrul ales." />
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: '1fr 1fr 1fr' }, gap: 1.25 }}>
          {users.map((u) => (
            <Card key={u.id} sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                <Person name={u.name} sub={u.department || u.role} />
                <Chip
                  size="small"
                  icon={u.devices > 0 ? <OkIcon /> : <NoIcon />}
                  color={u.devices > 0 ? 'success' : 'warning'}
                  label={u.devices > 0 ? `Activ${u.devices > 1 ? ` (${u.devices})` : ''}` : 'Oprit'}
                  sx={{ fontWeight: 700, flexShrink: 0 }}
                />
              </Stack>
              {u.devices > 0 && (
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
                  Ultima livrare reusita: {fmt(u.lastDeliveredAt)}
                </Typography>
              )}
              {u.lastError && (
                <Typography variant="caption" color="error.main" component="div" noWrap>
                  Ultima eroare: {u.lastError}
                </Typography>
              )}
            </Card>
          ))}
        </Box>
      )}
    </Box>
  );
};

const DeliveryTab = () => {
  const [days, setDays] = useState(7);
  const [type, setType] = useState('CHAT');
  const [userId, setUserId] = useState('');
  const [search, setSearch] = useState('');
  const { data: overview } = useGetPushOverviewQuery();
  const { currentData: data, isFetching, isError } = useGetDeliveryLogQuery({
    days,
    type,
    userId: userId || undefined,
    search: search.trim() || undefined,
  });

  return (
    <Box>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr 1fr', md: '160px 200px 1fr 1fr' },
          gap: 1.25,
          mb: 2,
        }}
      >
        <TextField select size="small" label="Perioada" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <MenuItem value={1}>Ultimele 24h</MenuItem>
          <MenuItem value={7}>Ultimele 7 zile</MenuItem>
          <MenuItem value={30}>Ultimele 30 zile</MenuItem>
        </TextField>
        <TextField select size="small" label="Tip" value={type} onChange={(e) => setType(e.target.value)}>
          <MenuItem value="CHAT">Mesaje chat</MenuItem>
          <MenuItem value="ALL">Toate notificarile</MenuItem>
        </TextField>
        <TextField select size="small" label="Utilizator" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <MenuItem value="">Toti</MenuItem>
          {(overview?.users || []).map((u) => (
            <MenuItem key={u.id} value={u.id}>
              {u.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          placeholder="Cauta in text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        />
      </Box>

      {isError ? (
        <Alert severity="error">Nu am putut incarca jurnalul.</Alert>
      ) : !data ? (
        <Box sx={{ py: 6, textAlign: 'center' }}>
          <CircularProgress />
        </Box>
      ) : (
        <Box sx={{ opacity: isFetching ? 0.6 : 1, transition: 'opacity .2s' }}>
          <Summary
            items={[
              { label: 'Notificari', value: data.summary.total },
              { label: 'Ajunse pe telefon', value: data.summary.pushed, color: 'success.main' },
              { label: 'Fara push activat', value: data.summary.noDevice, color: 'warning.main' },
              { label: 'Citite', value: data.summary.read, color: 'primary.main' },
            ]}
          />
          {data.rows.length === 0 ? (
            <EmptyState icon={<BellIcon />} title="Nicio notificare" description="Nu exista notificari pentru filtrele alese." />
          ) : (
            <Stack spacing={1.25}>
              {data.rows.map((r) => {
                const p = pushChip(r.pushStatus);
                return (
                  <Card key={r.id} sx={{ p: 1.5 }}>
                    <Stack
                      direction={{ xs: 'column', md: 'row' }}
                      spacing={{ xs: 1, md: 2 }}
                      justifyContent="space-between"
                      alignItems={{ xs: 'stretch', md: 'center' }}
                    >
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Person name={r.userName} sub={[r.department, fmt(r.createdAt)].filter(Boolean).join(' · ')} />
                        <Typography variant="body2" fontWeight={600} sx={{ mt: 1 }} noWrap>
                          {r.title}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          component="div"
                          sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
                        >
                          {r.message}
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flexShrink: 0 }}>
                        <Chip size="small" icon={<PhoneIcon />} color={p.color} variant="outlined" label={p.label} sx={{ fontWeight: 600 }} />
                        <Chip
                          size="small"
                          icon={<ReadIcon />}
                          color={r.isRead ? 'primary' : 'default'}
                          variant={r.isRead ? 'filled' : 'outlined'}
                          label={r.isRead ? `Citita ${fmt(r.readAt)}` : 'Necitita'}
                          sx={{ fontWeight: 600 }}
                        />
                      </Stack>
                    </Stack>
                  </Card>
                );
              })}
            </Stack>
          )}
        </Box>
      )}
    </Box>
  );
};

const NotificationDeliveryPage = () => {
  const [tab, setTab] = useState(0);
  return (
    <Box>
      <GradientHeader
        title="Livrare notificari"
        subtitle="Cine are push activat si daca notificarile au ajuns si au fost citite"
        icon={<BellIcon />}
      />
      <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="fullWidth" sx={{ mb: 2 }}>
        <Tab label="Push pe telefon" />
        <Tab label="Livrare notificari" />
      </Tabs>
      {tab === 0 ? <PushTab /> : <DeliveryTab />}
    </Box>
  );
};

export default memo(NotificationDeliveryPage);
