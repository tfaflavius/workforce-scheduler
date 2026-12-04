import { useState, useMemo, useEffect, useRef, useCallback, memo } from 'react';
import { useLocation } from 'react-router-dom';
import type { HighlightSwapState } from '../../types/navigation.types';
import { getStatusColor, getStatusLabel } from '../../utils/statusHelpers';
import { formatDateFull } from '../../utils/dateFormatters';
import {
  Box,
  Typography,
  Paper,
  Tabs,
  Tab,
  Card,
  CardContent,
  Stack,
  Chip,
  Button,
  Avatar,
  Skeleton,
  CircularProgress,
  Alert,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  IconButton,
  Tooltip,
  useTheme,
  useMediaQuery,
  alpha,
  Grid,
} from '@mui/material';
import {
  SwapHoriz as SwapIcon,
  Add as AddIcon,
  Check as CheckIcon,
  Close as CloseIcon,
  AccessTime as TimeIcon,
  Person as PersonIcon,
  CalendarMonth as CalendarIcon,
  Info as InfoIcon,
  Cancel as CancelIcon,
  HourglassEmpty as PendingIcon,
  CheckCircle as ApprovedIcon,
  Error as RejectedIcon,
  Inbox as InboxIcon,
  WarningAmber as WarningAmberIcon,
} from '@mui/icons-material';
import { GradientHeader, StatCard, FriendlyDialog } from '../../components/common';
import { useAppSelector } from '../../store/hooks';
import {
  useGetMySwapRequestsQuery,
  useCreateSwapRequestMutation,
  useRespondToSwapRequestMutation,
  useCancelSwapRequestMutation,
  useLazyGetUsersOnDateQuery,
  useLazyGetAvailableSwapDatesQuery,
} from '../../store/api/shiftSwaps.api';
import { useGetSchedulesQuery } from '../../store/api/schedulesApi';
import type { ShiftSwapRequest, ShiftSwapStatus, UserOnDate } from '../../types/shift-swap.types';
import type { ScheduleAssignment } from '../../types/schedule.types';
import { useSnackbar } from '../../contexts/SnackbarContext';

interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

function TabPanel(props: TabPanelProps) {
  const { children, value, index, ...other } = props;
  if (value !== index) return null;
  return (
    <div {...other}>
      <Box sx={{ pt: 2 }}>{children}</Box>
    </div>
  );
}


const getStatusIcon = (status: ShiftSwapStatus) => {
  switch (status) {
    case 'PENDING':
      return <PendingIcon />;
    case 'AWAITING_ADMIN':
      return <TimeIcon />;
    case 'APPROVED':
      return <ApprovedIcon />;
    case 'REJECTED':
      return <RejectedIcon />;
    case 'CANCELLED':
      return <CancelIcon />;
    case 'EXPIRED':
      return <CancelIcon />;
    default:
      return <InfoIcon />;
  }
};

// Helper to get shift info from notes
const getShiftInfoFromNotes = (notes: string | undefined | null) => {
  if (!notes) return { name: 'Liber', startTime: '', endTime: '' };
  // Check for leave (can be "Concediu" or "Concediu: Concediu de Odihna" etc.)
  if (notes === 'Concediu' || notes.startsWith('Concediu:') || notes.includes('Concediu')) return { name: 'Concediu', startTime: '', endTime: '' };
  if (notes.includes('07:00-19:00')) return { name: 'Zi 12h', startTime: '07:00', endTime: '19:00' };
  if (notes.includes('10:00-22:00')) return { name: 'Zi 12h', startTime: '10:00', endTime: '22:00' };
  if (notes.includes('19:00-07:00')) return { name: 'Noapte 12h', startTime: '19:00', endTime: '07:00' };
  if (notes.includes('09:00-17:00')) return { name: 'Zi 8h', startTime: '09:00', endTime: '17:00' };
  if (notes.includes('08:00-16:00')) return { name: 'Zi 8h', startTime: '08:00', endTime: '16:00' };
  if (notes.includes('13:00-21:00')) return { name: 'Zi 8h', startTime: '13:00', endTime: '21:00' };
  if (notes.includes('07:30-15:30')) return { name: 'Zi 8h', startTime: '07:30', endTime: '15:30' };
  if (notes.includes('06:00-14:00')) return { name: 'Zi 8h', startTime: '06:00', endTime: '14:00' };
  if (notes.includes('14:00-22:00')) return { name: 'Zi 8h', startTime: '14:00', endTime: '22:00' };
  if (notes.includes('22:00-06:00')) return { name: 'Noapte 8h', startTime: '22:00', endTime: '06:00' };
  return { name: notes, startTime: '', endTime: '' };
};

const ShiftSwapsPage = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const location = useLocation();
  const highlightSwapId = (location.state as HighlightSwapState | null)?.highlightSwapId;
  const highlightRef = useRef<HTMLDivElement>(null);
  const lastHandledIdRef = useRef<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const { user } = useAppSelector((state) => state.auth);
  const { notifySuccess, notifyError } = useSnackbar();
  const [tabValue, setTabValue] = useState(0);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [respondDialogOpen, setRespondDialogOpen] = useState(false);
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [detailRequest, setDetailRequest] = useState<ShiftSwapRequest | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<ShiftSwapRequest | null>(null);
  const [requesterDate, setRequesterDate] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [reason, setReason] = useState('');
  const [responseAccepted, setResponseAccepted] = useState<boolean | null>(null);
  const [responseMessage, setResponseMessage] = useState('');
  const [respondError, setRespondError] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
    variant?: 'warning' | 'error';
    confirmText?: string;
  }>({ open: false, title: '', message: '', onConfirm: () => {} });

  // API calls
  const { data: myRequests = [], isLoading: loadingRequests } = useGetMySwapRequestsQuery();
  const [createSwapRequest, { isLoading: creating }] = useCreateSwapRequestMutation();
  const [respondToSwap, { isLoading: responding }] = useRespondToSwapRequestMutation();
  const [cancelSwap, { isLoading: cancelling }] = useCancelSwapRequestMutation();
  const [getUsersOnDate, { data: usersOnDate = [] }] = useLazyGetUsersOnDateQuery();
  const [getAvailableSwapDates, { data: availableSwapDates = [], isLoading: loadingAvailableDates }] = useLazyGetAvailableSwapDatesQuery();

  // Get current month schedules to find my shifts
  const currentDate = new Date();
  const monthYear = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
  const { data: schedules = [] } = useGetSchedulesQuery({ monthYear });

  // Get my assignments
  const myAssignments = useMemo(() => {
    if (!schedules || !user) return [];
    const assignments: ScheduleAssignment[] = [];
    schedules.forEach((schedule) => {
      if (schedule.assignments) {
        const userAssignments = schedule.assignments.filter((a) => a.userId === user.id);
        assignments.push(...userAssignments);
      }
    });
    // Filter only future dates
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return assignments
      .filter((a) => new Date(a.shiftDate) >= today)
      .sort((a, b) => new Date(a.shiftDate).getTime() - new Date(b.shiftDate).getTime());
  }, [schedules, user]);

  // Separate my requests and requests where I'm a potential responder (I work on their target date)
  const sentRequests = useMemo(() => myRequests.filter((r) => r.requesterId === user?.id), [myRequests, user?.id]);
  const receivedRequests = useMemo(() => myRequests.filter((r) => r.requesterId !== user?.id), [myRequests, user?.id]);

  // Highlight swap from notification + auto-open detail dialog
  useEffect(() => {
    if (highlightSwapId && highlightSwapId !== lastHandledIdRef.current && myRequests.length > 0) {
      lastHandledIdRef.current = highlightSwapId;
      const request = myRequests.find((r) => r.id === highlightSwapId);
      if (request) {
        // Switch to correct tab
        const isSent = request.requesterId === user?.id;
        setTabValue(isSent ? 0 : 1);
        setHighlightedId(highlightSwapId);

        // Auto-open the detail dialog
        setDetailRequest(request);
        setDetailDialogOpen(true);

        setTimeout(() => {
          highlightRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 300);
        setTimeout(() => setHighlightedId(null), 4000);
      }
      window.history.replaceState({}, document.title);
    }
  }, [highlightSwapId, myRequests, user]);

  const handleTabChange = useCallback((_: React.SyntheticEvent, newValue: number) => {
    setTabValue(newValue);
  }, []);

  const handleOpenCreateDialog = useCallback(() => {
    setRequesterDate('');
    setTargetDate('');
    setReason('');
    setCreateDialogOpen(true);
  }, []);

  const handleRequesterDateChange = async (date: string) => {
    setRequesterDate(date);
    setTargetDate(''); // Reset target date when requester date changes
    if (date) {
      // Fetch available swap dates from the API (filtered by department + work position server-side)
      await getAvailableSwapDates(date);
    }
  };

  const handleTargetDateChange = async (date: string) => {
    setTargetDate(date);
    if (date) {
      // Find the selected assignment and its schedule's shiftPattern
      const selectedAssignment = myAssignments.find((a) => {
        const dateStr = typeof a.shiftDate === 'string'
          ? a.shiftDate.split('T')[0]
          : new Date(a.shiftDate).toISOString().split('T')[0];
        return dateStr === requesterDate;
      });

      // Find shiftPattern from the schedule that contains this assignment
      let shiftPattern: string | undefined;
      if (selectedAssignment) {
        const parentSchedule = schedules.find((s) =>
          s.assignments?.some((a) => a.id === selectedAssignment.id),
        );
        shiftPattern = parentSchedule?.shiftPattern || undefined;
      }

      // Pass department and shift pattern filters (no workPositionId - Control users swap across positions)
      await getUsersOnDate({
        date,
        departmentId: user?.departmentId || undefined,
        shiftPattern,
      });
    }
  };

  const handleCreateSwapRequest = async () => {
    if (!requesterDate || !targetDate || !reason.trim()) return;

    try {
      await createSwapRequest({
        requesterDate,
        targetDate,
        reason: reason.trim(),
      }).unwrap();
      setCreateDialogOpen(false);
      setRequesterDate('');
      setTargetDate('');
      setReason('');
      notifySuccess('Cererea de schimb a fost trimisa cu succes!');
    } catch (error: unknown) {
      const errorMsg = error && typeof error === 'object' && 'data' in error
        ? (error.data as { message?: string })?.message || 'A aparut o eroare la crearea cererii.'
        : 'A aparut o eroare la crearea cererii.';
      notifyError(errorMsg);
    }
  };

  const handleOpenRespondDialog = (request: ShiftSwapRequest, accepted: boolean) => {
    setSelectedRequest(request);
    setResponseAccepted(accepted);
    setResponseMessage('');
    setRespondError(null);
    setRespondDialogOpen(true);
  };

  const handleRespondToSwap = async () => {
    if (!selectedRequest || responseAccepted === null) return;

    try {
      await respondToSwap({
        id: selectedRequest.id,
        data: {
          response: responseAccepted ? 'ACCEPTED' as const : 'REJECTED' as const,
          message: responseMessage || undefined,
        },
      }).unwrap();
      setRespondDialogOpen(false);
      setSelectedRequest(null);
      setResponseAccepted(null);
      setResponseMessage('');
      notifySuccess(responseAccepted ? 'Ai acceptat cererea de schimb!' : 'Ai refuzat cererea de schimb.');
    } catch (error: unknown) {
      const errorMsg = error && typeof error === 'object' && 'data' in error
        ? (error.data as { message?: string })?.message || 'A aparut o eroare la procesarea raspunsului.'
        : 'A aparut o eroare la procesarea raspunsului.';
      setRespondError(errorMsg);
    }
  };

  const handleCancelSwap = (id: string) => {
    setConfirmDialog({
      open: true,
      title: 'Anuleaza cererea',
      message: 'Esti sigur ca vrei sa anulezi aceasta cerere de schimb?',
      variant: 'warning',
      confirmText: 'Anuleaza',
      onConfirm: async () => {
        try {
          await cancelSwap(id).unwrap();
          notifySuccess('Cererea a fost anulata.');
        } catch (error: unknown) {
          const errorMsg = error && typeof error === 'object' && 'data' in error
            ? (error.data as { message?: string })?.message || 'A aparut o eroare la anularea cererii.'
            : 'A aparut o eroare la anularea cererii.';
          notifyError(errorMsg);
        }
      },
    });
  };

  const formatDate = formatDateFull;

  const formatDateShort = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('ro-RO', {
      day: 'numeric',
      month: 'short',
    });
  };

  // Available target dates are now fetched from the API (filtered by department + work position)

  const renderRequestCard = (request: ShiftSwapRequest, isReceived: boolean = false) => {
    const isRequester = request.requesterId === user?.id;
    const myResponse = request.responses?.find((r) => r.responderId === user?.id);
    const acceptedResponse = request.responses?.find((r) => r.response === 'ACCEPTED');

    return (
      <Card
        key={request.id}
        ref={request.id === highlightedId ? highlightRef : undefined}
        onClick={() => { setDetailRequest(request); setDetailDialogOpen(true); }}
        sx={{
          mb: 2,
          cursor: 'pointer',
          transition: 'all 0.5s ease',
          '&:hover': { boxShadow: theme.shadows[4] },
          ...(request.id === highlightedId && {
            border: '2px solid',
            borderColor: 'primary.main',
            boxShadow: `0 0 12px ${alpha(theme.palette.primary.main, 0.4)}`,
            animation: 'highlightPulse 1s ease-in-out 3',
            '@keyframes highlightPulse': {
              '0%, 100%': { boxShadow: `0 0 8px ${alpha(theme.palette.primary.main, 0.3)}` },
              '50%': { boxShadow: `0 0 20px ${alpha(theme.palette.primary.main, 0.6)}` },
            },
          }),
        }}
      >
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={2}>
            <Box sx={{ flex: 1 }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <Chip
                  icon={getStatusIcon(request.status)}
                  label={getStatusLabel(request.status)}
                  color={getStatusColor(request.status)}
                  size="small"
                />
                <Typography variant="caption" color="text.secondary">
                  {new Date(request.createdAt).toLocaleDateString('ro-RO')}
                </Typography>
              </Stack>

              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <CalendarIcon color="action" fontSize="small" />
                <Typography variant="body1" fontWeight="medium">
                  {formatDateShort(request.requesterDate)}
                  <SwapIcon sx={{ mx: 0.5, verticalAlign: 'middle', fontSize: '1rem' }} />
                  {formatDateShort(request.targetDate)}
                </Typography>
              </Stack>

              {isReceived && request.requester && (
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1, minWidth: 0 }}>
                  <PersonIcon color="action" fontSize="small" sx={{ flexShrink: 0 }} />
                  <Typography variant="body2" color="text.secondary" noWrap>
                    Cerere de la: <strong>{request.requester.fullName}</strong>
                  </Typography>
                </Stack>
              )}

              {!isReceived && acceptedResponse && (
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1, minWidth: 0 }}>
                  <CheckIcon color="success" fontSize="small" sx={{ flexShrink: 0 }} />
                  <Typography variant="body2" color="success.main" noWrap>
                    Acceptat de: <strong>{acceptedResponse.responder?.fullName}</strong>
                  </Typography>
                </Stack>
              )}

              {request.reason && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    mt: 1,
                    fontStyle: 'italic',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                  }}
                >
                  "{request.reason}"
                </Typography>
              )}
            </Box>

            <Stack direction="row" spacing={1}>
              {/* Actions for received requests */}
              {isReceived && (request.status === 'PENDING' || request.status === 'AWAITING_ADMIN') && !myResponse && (
                <>
                  <Button
                    variant="contained"
                    color="success"
                    size="small"
                    startIcon={<CheckIcon />}
                    onClick={(e) => { e.stopPropagation(); handleOpenRespondDialog(request, true); }}
                  >
                    Accepta
                  </Button>
                  <Button
                    variant="outlined"
                    color="error"
                    size="small"
                    startIcon={<CloseIcon />}
                    onClick={(e) => { e.stopPropagation(); handleOpenRespondDialog(request, false); }}
                  >
                    Refuza
                  </Button>
                </>
              )}

              {/* Show my response if already responded */}
              {isReceived && myResponse && (
                <Chip
                  icon={myResponse.response === 'ACCEPTED' ? <CheckIcon /> : <CloseIcon />}
                  label={myResponse.response === 'ACCEPTED' ? 'Ai acceptat' : 'Ai refuzat'}
                  color={myResponse.response === 'ACCEPTED' ? 'success' : 'error'}
                  variant="outlined"
                />
              )}

              {/* Cancel button for sent requests */}
              {isRequester && request.status === 'PENDING' && (
                <Tooltip title="Anuleaza cererea">
                  <IconButton
                    color="error"
                    onClick={(e) => { e.stopPropagation(); handleCancelSwap(request.id); }}
                    disabled={cancelling}
                  >
                    <CancelIcon />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          </Stack>
        </CardContent>
      </Card>
    );
  };

  if (loadingRequests) {
    return (
      <Box sx={{ width: '100%', p: { xs: 0, sm: 1 } }}>
        {/* Header skeleton */}
        <Skeleton variant="rounded" height={100} sx={{ mb: 3, borderRadius: 3 }} />
        {/* Stats skeleton */}
        <Stack direction="row" spacing={2} sx={{ mb: 3 }}>
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} variant="rounded" height={90} sx={{ flex: 1, borderRadius: 2 }} />
          ))}
        </Stack>
        {/* Tabs skeleton */}
        <Skeleton variant="rounded" height={48} sx={{ mb: 2, borderRadius: 2 }} />
        {/* Cards skeleton */}
        <Stack spacing={1.5}>
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} variant="rounded" height={130} sx={{ borderRadius: 2 }} />
          ))}
        </Stack>
      </Box>
    );
  }

  // Calculate stats
  const pendingRequestsCount = sentRequests.filter(r => r.status === 'PENDING').length;
  const unrespondedCount = receivedRequests.filter(r => (r.status === 'PENDING' || r.status === 'AWAITING_ADMIN') && !r.responses?.find(res => res.responderId === user?.id)).length;

  return (
    <Box sx={{ width: '100%' }}>
      {/* Header with Gradient */}
      <GradientHeader
        title="Schimburi de Ture"
        subtitle="Solicita sau gestioneaza schimburile de ture cu colegii"
        icon={<SwapIcon />}
        gradient="#475569 0%, #64748b 100%"
      />

      {/* Summary Cards */}
      <Grid container spacing={{ xs: 1.5, sm: 2 }} sx={{ mb: 3 }}>
        <Grid size={{ xs: 6, sm: 6, md: 4 }}>
          <StatCard
            title="Cererile Mele"
            value={sentRequests.length}
            subtitle={pendingRequestsCount > 0 ? `${pendingRequestsCount} in asteptare` : 'Nicio cerere activa'}
            icon={<SwapIcon sx={{ fontSize: { xs: 22, sm: 26 }, color: 'secondary.main' }} />}
            color={theme.palette.secondary.main}
            bgColor={alpha(theme.palette.secondary.main, 0.12)}
            delay={0}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 4 }}>
          <StatCard
            title="Cereri Primite"
            value={receivedRequests.length}
            subtitle={unrespondedCount > 0 ? `${unrespondedCount} necesita raspuns` : 'Toate rezolvate'}
            icon={<InboxIcon sx={{ fontSize: { xs: 22, sm: 26 }, color: 'success.main' }} />}
            color={theme.palette.success.main}
            bgColor={alpha(theme.palette.success.main, 0.12)}
            delay={100}
            urgent={unrespondedCount > 0}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <Box sx={{ display: 'flex', justifyContent: { xs: 'stretch', sm: 'flex-end' }, height: '100%' }}>
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={handleOpenCreateDialog}
              fullWidth={isMobile}
              size="large"
              sx={{
                px: 3,
                py: { xs: 1.5, sm: 2 },
                fontWeight: 600,
                borderRadius: 2,
                bgcolor: 'secondary.main',
                boxShadow: `0 4px 14px ${alpha(theme.palette.secondary.main, 0.3)}`,
                '&:hover': {
                  bgcolor: 'secondary.dark',
                  boxShadow: `0 6px 20px ${alpha(theme.palette.secondary.main, 0.4)}`,
                },
              }}
            >
              Cerere Noua
            </Button>
          </Box>
        </Grid>
      </Grid>

      {/* Tabs */}
      <Paper sx={{ width: '100%' }}>
        <Tabs
          value={tabValue}
          onChange={handleTabChange}
          variant={isMobile ? 'fullWidth' : 'standard'}
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          <Tab
            label={
              <Stack direction="row" alignItems="center" spacing={1}>
                <span>Cererile Mele</span>
                {sentRequests.length > 0 && (
                  <Chip label={sentRequests.length} size="small" color="primary" />
                )}
              </Stack>
            }
          />
          <Tab
            label={
              <Stack direction="row" alignItems="center" spacing={1}>
                <span>Cereri Primite</span>
                {receivedRequests.filter((r) => (r.status === 'PENDING' || r.status === 'AWAITING_ADMIN') && !r.responses?.find((res) => res.responderId === user?.id)).length > 0 && (
                  <Chip
                    label={receivedRequests.filter((r) => (r.status === 'PENDING' || r.status === 'AWAITING_ADMIN') && !r.responses?.find((res) => res.responderId === user?.id)).length}
                    size="small"
                    color="warning"
                  />
                )}
              </Stack>
            }
          />
        </Tabs>

        <Box sx={{ p: { xs: 2, sm: 3 } }}>
          {/* Sent Requests */}
          <TabPanel value={tabValue} index={0}>
            {sentRequests.length === 0 ? (
              <Alert severity="info" icon={<SwapIcon />}>
                Nu ai trimis nicio cerere de schimb. Apasa "Cerere Noua" pentru a solicita un schimb de tura.
              </Alert>
            ) : (
              sentRequests.map((request) => renderRequestCard(request, false))
            )}
          </TabPanel>

          {/* Received Requests */}
          <TabPanel value={tabValue} index={1}>
            {receivedRequests.length === 0 ? (
              <Alert severity="info" icon={<SwapIcon />}>
                Nu ai primit nicio cerere de schimb de la colegi.
              </Alert>
            ) : (
              receivedRequests.map((request) => renderRequestCard(request, true))
            )}
          </TabPanel>
        </Box>
      </Paper>

      {/* Create Swap Request Dialog */}
      <FriendlyDialog
        open={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
        icon={<SwapIcon />}
        variant="primary"
        title="Cerere Noua de Schimb"
        subtitle="Selecteaza datele si colegul pentru schimb"
        actions={
          <>
            <Button onClick={() => setCreateDialogOpen(false)}>Anuleaza</Button>
            <Button
              variant="contained"
              onClick={handleCreateSwapRequest}
              disabled={!requesterDate || !targetDate || !reason.trim() || creating}
              startIcon={creating ? <CircularProgress size={20} /> : <SwapIcon />}
            >
              {creating ? 'Se trimite...' : 'Trimite Cererea'}
            </Button>
          </>
        }
      >
        <Stack spacing={{ xs: 2, sm: 3 }}>
          {/* Select My Date (requester date) */}
          <FormControl fullWidth>
            <InputLabel>Tura mea pe care vreau sa o schimb</InputLabel>
            <Select
              value={requesterDate}
              onChange={(e) => handleRequesterDateChange(e.target.value)}
              label="Tura mea pe care vreau sa o schimb"
            >
              {myAssignments.length === 0 ? (
                <MenuItem disabled>Nu ai ture programate</MenuItem>
              ) : (
                myAssignments.map((assignment) => {
                  const shiftInfo = getShiftInfoFromNotes(assignment.notes);
                  const dateStr = typeof assignment.shiftDate === 'string'
                    ? assignment.shiftDate.split('T')[0]
                    : new Date(assignment.shiftDate).toISOString().split('T')[0];
                  return (
                    <MenuItem key={assignment.id} value={dateStr}>
                      {formatDate(dateStr)} - {shiftInfo.name}
                      {shiftInfo.startTime && ` (${shiftInfo.startTime} - ${shiftInfo.endTime})`}
                    </MenuItem>
                  );
                })
              )}
            </Select>
          </FormControl>

          {/* Select Target Date */}
          <FormControl fullWidth>
            <InputLabel>Data pe care o doresc</InputLabel>
            <Select
              value={targetDate}
              onChange={(e) => handleTargetDateChange(e.target.value)}
              label="Data pe care o doresc"
              disabled={!requesterDate}
            >
              {loadingAvailableDates ? (
                <MenuItem disabled>Se incarca datele...</MenuItem>
              ) : availableSwapDates.length === 0 ? (
                <MenuItem disabled>
                  {requesterDate ? 'Nu sunt date disponibile cu colegi din acelasi departament' : 'Selecteaza mai intai tura ta'}
                </MenuItem>
              ) : (
                availableSwapDates
                  .map((dateInfo) => (
                    <MenuItem key={dateInfo.date} value={dateInfo.date}>
                      {formatDate(dateInfo.date)} ({dateInfo.count} {dateInfo.count === 1 ? 'coleg' : 'colegi'} lucreaza)
                    </MenuItem>
                  ))
              )}
            </Select>
          </FormControl>

          {/* Show users working on target date */}
          {targetDate && usersOnDate.length > 0 && (
            <Alert severity="info">
              <Typography variant="body2" sx={{ mb: 1 }}>
                <strong>Colegi care lucreaza in {formatDateShort(targetDate)}:</strong>
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ gap: 1 }}>
                {usersOnDate.map((u: UserOnDate) => (
                  <Chip
                    key={u.id}
                    avatar={<Avatar sx={{ width: 24, height: 24, fontSize: '0.75rem' }}>{u.fullName?.charAt(0).toUpperCase()}</Avatar>}
                    label={u.fullName}
                    size="small"
                    variant="outlined"
                  />
                ))}
              </Stack>
            </Alert>
          )}

          {/* Reason */}
          <TextField
            label="Motivul cererii"
            multiline
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explica de ce doresti sa faci schimbul..."
            required
            helperText="Obligatoriu - explica motivul cererii tale"
          />

          <Alert severity="info">
            Dupa ce trimiti cererea, toti colegii care lucreaza in data dorita vor fi notificati.
            Daca cineva accepta, un administrator va trebui sa aprobe schimbul final.
          </Alert>
        </Stack>
      </FriendlyDialog>

      {/* Respond Dialog */}
      <FriendlyDialog
        open={respondDialogOpen}
        onClose={() => { setRespondDialogOpen(false); setRespondError(null); }}
        icon={<SwapIcon />}
        variant="info"
        title="Raspunde la Cererea de Schimb"
        actions={
          <>
            <Button onClick={() => { setRespondDialogOpen(false); setRespondError(null); }}>Anuleaza</Button>
            <Button
              variant="contained"
              color={responseAccepted ? 'success' : 'error'}
              onClick={handleRespondToSwap}
              disabled={responding}
              startIcon={responding ? <CircularProgress size={20} /> : (responseAccepted ? <CheckIcon /> : <CloseIcon />)}
            >
              {responding ? 'Se proceseaza...' : (responseAccepted ? 'Accepta' : 'Refuza')}
            </Button>
          </>
        }
      >
        <Stack spacing={{ xs: 1.5, sm: 2 }}>
          {selectedRequest && (
            <>
              <Alert severity={responseAccepted ? 'success' : 'warning'}>
                {responseAccepted
                  ? formatDateShort(selectedRequest.requesterDate) === formatDateShort(selectedRequest.targetDate)
                    ? `Vei accepta sa faci schimb de tura cu ${selectedRequest.requester?.fullName} in ${formatDateShort(selectedRequest.targetDate)}. Tu vei lucra tura ${selectedRequest.requesterShiftType}, iar ${selectedRequest.requester?.fullName} va lucra tura ${selectedRequest.targetShiftType}.`
                    : `Vei accepta sa faci schimb cu ${selectedRequest.requester?.fullName}. Tu vei lucra in ${formatDateShort(selectedRequest.requesterDate)} in loc de ${formatDateShort(selectedRequest.targetDate)}.`
                  : `Vei refuza cererea de schimb de la ${selectedRequest.requester?.fullName}.`}
              </Alert>
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  <strong>Detalii schimb:</strong>
                </Typography>
                {formatDateShort(selectedRequest.requesterDate) === formatDateShort(selectedRequest.targetDate) ? (
                  <>
                    <Typography variant="body2">
                      • {selectedRequest.requester?.fullName} are tura: <strong>{selectedRequest.requesterShiftType}</strong> si vrea tura: <strong>{selectedRequest.targetShiftType}</strong>
                    </Typography>
                    <Typography variant="body2">
                      • Data: <strong>{formatDateShort(selectedRequest.targetDate)}</strong>
                    </Typography>
                  </>
                ) : (
                  <>
                    <Typography variant="body2">
                      • {selectedRequest.requester?.fullName} vrea sa lucreze in: <strong>{formatDateShort(selectedRequest.targetDate)}</strong>
                    </Typography>
                    <Typography variant="body2">
                      • In schimb, tu vei lucra in: <strong>{formatDateShort(selectedRequest.requesterDate)}</strong>
                    </Typography>
                  </>
                )}
              </Paper>
            </>
          )}
          {respondError && (
            <Alert severity="error" onClose={() => setRespondError(null)}>
              {respondError}
            </Alert>
          )}
          <TextField
            label="Mesaj (optional)"
            multiline
            rows={2}
            value={responseMessage}
            onChange={(e) => setResponseMessage(e.target.value)}
            placeholder={responseAccepted ? 'Adauga un mesaj...' : 'Explica de ce refuzi...'}
          />
        </Stack>
      </FriendlyDialog>

      {/* Detail View Dialog */}
      <FriendlyDialog
        open={detailDialogOpen}
        onClose={() => setDetailDialogOpen(false)}
        icon={<SwapIcon />}
        variant="info"
        title="Detalii Cerere de Schimb"
        maxWidth="sm"
        actions={
          <>
            <Button onClick={() => setDetailDialogOpen(false)}>Inchide</Button>
            {detailRequest && detailRequest.requesterId !== user?.id &&
              (detailRequest.status === 'PENDING' || detailRequest.status === 'AWAITING_ADMIN') &&
              !detailRequest.responses?.find(r => r.responderId === user?.id) && (
              <>
                <Button
                  variant="contained"
                  color="success"
                  size="small"
                  startIcon={<CheckIcon />}
                  onClick={() => {
                    setDetailDialogOpen(false);
                    handleOpenRespondDialog(detailRequest, true);
                  }}
                >
                  Accepta
                </Button>
                <Button
                  variant="outlined"
                  color="error"
                  size="small"
                  startIcon={<CloseIcon />}
                  onClick={() => {
                    setDetailDialogOpen(false);
                    handleOpenRespondDialog(detailRequest, false);
                  }}
                >
                  Refuza
                </Button>
              </>
            )}
          </>
        }
      >
        {detailRequest && (
          <Stack spacing={2}>
            <Box>
              <Chip
                icon={getStatusIcon(detailRequest.status)}
                label={getStatusLabel(detailRequest.status)}
                color={getStatusColor(detailRequest.status)}
              />
            </Box>

            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                <strong>Schimb de ture:</strong>
              </Typography>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <CalendarIcon color="action" fontSize="small" />
                <Typography variant="body1" fontWeight="medium">
                  {formatDate(detailRequest.requesterDate)}
                  <SwapIcon sx={{ mx: 1, verticalAlign: 'middle', fontSize: '1.2rem' }} />
                  {formatDate(detailRequest.targetDate)}
                </Typography>
              </Stack>

              {detailRequest.requester && (
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                  <PersonIcon color="action" fontSize="small" />
                  <Typography variant="body2">
                    Solicitant: <strong>{detailRequest.requester.fullName}</strong>
                  </Typography>
                </Stack>
              )}

              {detailRequest.responses?.find(r => r.response === 'ACCEPTED') && (
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                  <CheckIcon color="success" fontSize="small" />
                  <Typography variant="body2" color="success.main">
                    Acceptat de: <strong>{detailRequest.responses.find(r => r.response === 'ACCEPTED')?.responder?.fullName}</strong>
                  </Typography>
                </Stack>
              )}
            </Paper>

            {detailRequest.reason && (
              <Box>
                <Typography variant="caption" color="text.secondary">Motiv</Typography>
                <Typography variant="body1" sx={{ fontStyle: 'italic' }}>
                  &ldquo;{detailRequest.reason}&rdquo;
                </Typography>
              </Box>
            )}

            {detailRequest.responses && detailRequest.responses.length > 0 && (
              <Box>
                <Typography variant="caption" color="text.secondary">Raspunsuri</Typography>
                <Stack spacing={1} sx={{ mt: 0.5 }}>
                  {detailRequest.responses.map((response) => (
                    <Paper key={response.id} variant="outlined" sx={{ p: 1.5 }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="body2">{response.responder?.fullName}</Typography>
                        <Chip
                          icon={response.response === 'ACCEPTED' ? <CheckIcon /> : <CloseIcon />}
                          label={response.response === 'ACCEPTED' ? 'Acceptat' : 'Refuzat'}
                          color={response.response === 'ACCEPTED' ? 'success' : 'error'}
                          size="small"
                        />
                      </Stack>
                      {response.message && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, fontStyle: 'italic' }}>
                          &ldquo;{response.message}&rdquo;
                        </Typography>
                      )}
                    </Paper>
                  ))}
                </Stack>
              </Box>
            )}

            <Typography variant="caption" color="text.secondary">
              Creat la: {new Date(detailRequest.createdAt).toLocaleString('ro-RO')}
            </Typography>
          </Stack>
        )}
      </FriendlyDialog>

      <FriendlyDialog
        open={confirmDialog.open}
        onClose={() => setConfirmDialog(prev => ({ ...prev, open: false }))}
        title={confirmDialog.title}
        variant={confirmDialog.variant || 'warning'}
        icon={<WarningAmberIcon />}
        onConfirm={async () => {
          await confirmDialog.onConfirm();
          setConfirmDialog(prev => ({ ...prev, open: false }));
        }}
        confirmText={confirmDialog.confirmText || 'Confirma'}
        cancelText="Anuleaza"
      >
        <Typography>{confirmDialog.message}</Typography>
      </FriendlyDialog>
    </Box>
  );
};

export default memo(ShiftSwapsPage);
