import { useState, useMemo, useEffect, useRef, memo } from 'react';
import {
  Box,
  Typography,
  Paper,
  Grid,
  Stack,
  Chip,
  Divider,
  Skeleton,
  IconButton,
  Tooltip,
  ToggleButton,
  ToggleButtonGroup,
  Card,
  CardContent,
  Avatar,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Alert,
  Button,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import {
  Today as TodayIcon,
  AccessTime as TimeIcon,
  NavigateBefore as PrevIcon,
  NavigateNext as NextIcon,
  WbSunny as DayIcon,
  NightsStay as NightIcon,
  EventBusy as NoShiftIcon,
  WorkHistory as HoursIcon,
  EventAvailable as ShiftIcon,
  LocationOn as LocationIcon,
  Group as ColleaguesIcon,
} from '@mui/icons-material';
import { useLocation } from 'react-router-dom';
import { useGetSchedulesQuery, useGetMonthlyColleaguesQuery } from '../../store/api/schedulesApi';
import { useGetApprovedLeavesByMonthQuery } from '../../store/api/leaveRequests.api';
import { useAppSelector } from '../../store/hooks';
import type { WorkSchedule, ScheduleAssignment } from '../../types/schedule.types';
import type { HighlightScheduleState } from '../../types/navigation.types';

// Helper function to parse shift info from notes
const getShiftInfoFromNotes = (notes: string | undefined | null) => {
  if (!notes) return { name: 'Liber', code: '-', color: '#94a3b8', isNightShift: false, isLeave: false, startTime: '', endTime: '', hours: 0 };

  // Check for leave (can be "Concediu" or "Concediu: Concediu de Odihna" etc.)
  if (notes === 'Concediu' || notes.startsWith('Concediu:') || notes.includes('Concediu')) {
    return { name: 'Concediu', code: 'CO', color: '#d97706', isNightShift: false, isLeave: true, startTime: '', endTime: '', hours: 0 };
  }
  if (notes.includes('07:00-19:00')) {
    return { name: 'Zi 12h', code: 'Z', color: '#10b981', isNightShift: false, isLeave: false, startTime: '07:00', endTime: '19:00', hours: 12 };
  }
  if (notes.includes('10:00-22:00')) {
    return { name: 'Zi 12h', code: 'Z10', color: '#65a30d', isNightShift: false, isLeave: false, startTime: '10:00', endTime: '22:00', hours: 12 };
  }
  if (notes.includes('09:00-17:00')) {
    return { name: 'Zi 8h', code: 'Z4', color: '#0d9488', isNightShift: false, isLeave: false, startTime: '09:00', endTime: '17:00', hours: 8 };
  }
  if (notes.includes('08:00-16:00')) {
    return { name: 'Zi 8h', code: 'Z5', color: '#ea580c', isNightShift: false, isLeave: false, startTime: '08:00', endTime: '16:00', hours: 8 };
  }
  if (notes.includes('13:00-21:00')) {
    return { name: 'Zi 8h', code: 'Z6', color: '#6d28d9', isNightShift: false, isLeave: false, startTime: '13:00', endTime: '21:00', hours: 8 };
  }
  if (notes.includes('19:00-07:00')) {
    return { name: 'Noapte 12h', code: 'N', color: '#3b82f6', isNightShift: true, isLeave: false, startTime: '19:00', endTime: '07:00', hours: 12 };
  }
  if (notes.includes('07:30-15:30')) {
    return { name: 'Zi 8h', code: 'Z3', color: '#a16207', isNightShift: false, isLeave: false, startTime: '07:30', endTime: '15:30', hours: 8 };
  }
  if (notes.includes('06:00-14:00')) {
    return { name: 'Zi 8h', code: 'Z1', color: '#0891b2', isNightShift: false, isLeave: false, startTime: '06:00', endTime: '14:00', hours: 8 };
  }
  if (notes.includes('14:00-22:00')) {
    return { name: 'Zi 8h', code: 'Z2', color: '#7c3aed', isNightShift: false, isLeave: false, startTime: '14:00', endTime: '22:00', hours: 8 };
  }
  if (notes.includes('22:00-06:00')) {
    return { name: 'Noapte 8h', code: 'N8', color: '#1e40af', isNightShift: true, isLeave: false, startTime: '22:00', endTime: '06:00', hours: 8 };
  }
  return { name: notes, code: '?', color: '#94a3b8', isNightShift: false, isLeave: false, startTime: '', endTime: '', hours: 0 };
};

// Constants extracted outside component to avoid re-creation per render
const MONTH_NAMES = [
  'Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie',
  'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie',
];
const DAY_NAMES = ['Dum', 'Lun', 'Mar', 'Mie', 'Joi', 'Vin', 'Sam'];
const DAY_NAMES_FULL = ['Duminica', 'Luni', 'Marti', 'Miercuri', 'Joi', 'Vineri', 'Sambata'];

const MySchedulePage = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const isTablet = useMediaQuery(theme.breakpoints.down('md'));
  const { user } = useAppSelector((state) => state.auth);
  const location = useLocation();
  const hasHandledState = useRef(false);
  const highlightMonthYear = (location.state as HighlightScheduleState | null)?.highlightMonthYear;
  const [viewMode, setViewMode] = useState<'week' | 'month'>('month');
  const [currentDate, setCurrentDate] = useState(new Date());

  // Handle navigation from notification — set calendar to the correct month
  useEffect(() => {
    if (highlightMonthYear && !hasHandledState.current) {
      hasHandledState.current = true;
      const [y, m] = highlightMonthYear.split('-').map(Number);
      if (y && m) {
        setCurrentDate(new Date(y, m - 1, 1));
      }
      window.history.replaceState({}, document.title);
    }
  }, [highlightMonthYear]);

  const currentMonth = currentDate.getMonth() + 1;
  const currentYear = currentDate.getFullYear();
  const monthYear = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;

  // Afiseaza programele aprobate sau in asteptare pentru utilizatorul curent
  const { data: schedules, isLoading } = useGetSchedulesQuery({
    monthYear,
  });

  // Obtine concediile aprobate pentru luna curenta
  const { data: approvedLeaves = [] } = useGetApprovedLeavesByMonthQuery(monthYear);

  // Colegii de tura la Dispecerat, pe zi, pentru luna curenta
  const { data: monthlyColleagues } = useGetMonthlyColleaguesQuery(monthYear);

  // Zilele de Dispecerat ale userului, gata de afisat: data formatata + colegi (exclus el),
  // + tura proprie (Zi/Noapte) in ziua respectiva.
  const colleagueDays = useMemo(() => {
    if (!monthlyColleagues?.days?.length) return [];
    return monthlyColleagues.days.map((day) => {
      const [y, m, d] = day.date.split('-').map(Number);
      const dateObj = new Date(y, (m || 1) - 1, d || 1);
      const mine = day.colleagues.find((c) => c.isCurrentUser);
      const others = day.colleagues
        .filter((c) => !c.isCurrentUser)
        .map((c) => ({ userName: c.userName, shiftCode: c.shiftCode }));
      return {
        date: day.date,
        label: `${DAY_NAMES_FULL[dateObj.getDay()]}, ${dateObj.getDate()} ${MONTH_NAMES[dateObj.getMonth()]}`,
        myShiftCode: mine?.shiftCode || '',
        others,
      };
    });
  }, [monthlyColleagues]);

  // Concediile aprobate ale utilizatorului curent
  const myApprovedLeaveDates = useMemo(() => {
    if (!user) return new Set<string>();
    const dates = new Set<string>();
    approvedLeaves
      .filter(leave => leave.userId === user.id)
      .forEach(leave => {
        leave.dates.forEach(date => dates.add(date));
      });
    return dates;
  }, [approvedLeaves, user]);

  // Get all assignments for current user
  const myAssignments = useMemo(() => {
    if (!schedules || !user) return [];

    const allAssignments: ScheduleAssignment[] = [];
    schedules.forEach((schedule: WorkSchedule) => {
      if (schedule.assignments) {
        const userAssignments = schedule.assignments.filter(
          (a) => a.userId === user.id
        );
        allAssignments.push(...userAssignments);
      }
    });
    // Sort by date
    return allAssignments.sort(
      (a, b) => new Date(a.shiftDate).getTime() - new Date(b.shiftDate).getTime()
    );
  }, [schedules, user]);

  const getAssignmentForDate = (date: Date): ScheduleAssignment | undefined => {
    // Use local date formatting to avoid timezone issues
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;

    // Mai intai cauta in asignarile din program
    const existingAssignment = myAssignments.find((a) => {
      // Handle both string dates and Date objects
      const assignmentDate = typeof a.shiftDate === 'string'
        ? a.shiftDate.split('T')[0]
        : new Date(a.shiftDate).toISOString().split('T')[0];
      return assignmentDate === dateStr;
    });

    if (existingAssignment) return existingAssignment;

    // Daca nu exista asignare dar e zi de concediu aprobat, returneaza o asignare virtuala
    if (myApprovedLeaveDates.has(dateStr)) {
      return {
        id: `leave-${dateStr}`,
        workScheduleId: '',
        scheduleId: '',
        userId: user?.id || '',
        shiftTypeId: '',
        shiftDate: dateStr,
        isRestDay: true,
        notes: 'Concediu',
        durationHours: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as ScheduleAssignment;
    }

    return undefined;
  };

  const getDatesForView = () => {
    const dates: Date[] = [];

    if (viewMode === 'week') {
      const startOfWeek = new Date(currentDate);
      const day = startOfWeek.getDay();
      // Daca e Duminica (day=0), saptamana incepe cu 6 zile in urma (Luni trecut)
      // Altfel, saptamana incepe Luni (day-1 zile in urma)
      const daysToSubtract = day === 0 ? 6 : day - 1;
      startOfWeek.setDate(startOfWeek.getDate() - daysToSubtract);

      for (let i = 0; i < 7; i++) {
        const date = new Date(startOfWeek);
        date.setDate(startOfWeek.getDate() + i);
        dates.push(date);
      }
    } else {
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();
      const daysInMonth = new Date(year, month + 1, 0).getDate();

      for (let i = 1; i <= daysInMonth; i++) {
        dates.push(new Date(year, month, i));
      }
    }

    return dates;
  };

  const navigatePeriod = (direction: 'prev' | 'next') => {
    const newDate = new Date(currentDate);
    if (viewMode === 'week') {
      newDate.setDate(newDate.getDate() + (direction === 'next' ? 7 : -7));
    } else {
      newDate.setMonth(newDate.getMonth() + (direction === 'next' ? 1 : -1));
    }
    setCurrentDate(newDate);
  };

  const goToToday = () => {
    setCurrentDate(new Date());
  };

  const isToday = (date: Date) => {
    const today = new Date();
    return (
      date.getDate() === today.getDate() &&
      date.getMonth() === today.getMonth() &&
      date.getFullYear() === today.getFullYear()
    );
  };

  const dates = getDatesForView();
  const todayAssignment = getAssignmentForDate(new Date());

  // Statistics - memoized to avoid re-parsing notes on every render
  const { totalHours, totalShifts, dayShifts, nightShifts } = useMemo(() => {
    let hours = 0;
    let day = 0;
    let night = 0;
    for (const a of myAssignments) {
      const info = getShiftInfoFromNotes(a.notes);
      hours += info.hours;
      if (info.isNightShift) night++;
      else day++;
    }
    return { totalHours: hours, totalShifts: myAssignments.length, dayShifts: day, nightShifts: night };
  }, [myAssignments]);

  // Calculeaza zilele lucratoare si norma de ore pentru luna curenta
  const workingDaysInMonth = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let workingDays = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const dayOfWeek = date.getDay();
      if (dayOfWeek !== 0 && dayOfWeek !== 6) {
        workingDays++;
      }
    }
    return workingDays;
  }, [currentDate]);

  const monthlyHoursNorm = workingDaysInMonth * 8;
  const hoursDifference = totalHours - monthlyHoursNorm;

  if (isLoading) {
    return (
      <Box sx={{ width: '100%', p: { xs: 0, sm: 1 } }}>
        <Skeleton variant="rounded" height={80} sx={{ mb: 2, borderRadius: 3 }} />
        <Skeleton variant="rounded" height={48} sx={{ mb: 2, borderRadius: 2, width: '60%' }} />
        <Stack spacing={0.5}>
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} variant="rounded" height={52} sx={{ borderRadius: 1 }} />
          ))}
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ width: '100%' }}>
      {/* Header */}
      <Box sx={{ mb: { xs: 2, sm: 3, md: 4 } }}>
        <Typography
          variant="h5"
          fontWeight="bold"
          gutterBottom
          sx={{ fontSize: { xs: '1.25rem', sm: '1.5rem', md: '1.75rem' } }}
        >
          Programul Meu de Lucru
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}>
          Vizualizeaza programul tau zilnic si lunar
        </Typography>
      </Box>

      {/* Today's Shift Card */}
      <Paper
        sx={{
          p: { xs: 2, sm: 3 },
          mb: { xs: 2, sm: 3, md: 4 },
          background: todayAssignment
            ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
            : 'linear-gradient(135deg, #43a047 0%, #1b5e20 100%)',
          color: 'white',
        }}
      >
        <Grid container spacing={{ xs: 2, sm: 3 }} alignItems="center">
          <Grid size={{ xs: 12, md: 6 }}>
            <Stack direction="row" alignItems="center" spacing={{ xs: 2, sm: 3 }}>
              <Avatar
                sx={{
                  width: { xs: 56, sm: 80 },
                  height: { xs: 56, sm: 80 },
                  bgcolor: 'rgba(255,255,255,0.2)',
                }}
              >
                <TodayIcon sx={{ fontSize: { xs: 28, sm: 40 } }} />
              </Avatar>
              <Box sx={{ minWidth: 0 }}>
                <Typography
                  variant="overline"
                  sx={{
                    opacity: 0.8,
                    letterSpacing: 1,
                    fontSize: { xs: '0.6rem', sm: '0.75rem' },
                    display: 'block'
                  }}
                >
                  Azi, {new Date().toLocaleDateString('ro-RO', {
                    weekday: isMobile ? 'short' : 'long',
                    day: 'numeric',
                    month: isMobile ? 'short' : 'long',
                  })}
                </Typography>
                {todayAssignment ? (() => {
                  const shiftInfo = getShiftInfoFromNotes(todayAssignment.notes);
                  const workPosition = todayAssignment.workPosition;
                  return (
                  <>
                    <Typography
                      variant="h4"
                      fontWeight="bold"
                      sx={{ my: 0.5, fontSize: { xs: '1.25rem', sm: '1.5rem', md: '2rem' } }}
                      noWrap
                    >
                      {shiftInfo.name}
                    </Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1}>
                      <Chip
                        icon={shiftInfo.isNightShift ? <NightIcon /> : <DayIcon />}
                        label={shiftInfo.isNightShift ? 'Noapte' : 'Zi'}
                        size="small"
                        sx={{ bgcolor: 'rgba(255,255,255,0.2)', color: 'white' }}
                      />
                      <Typography variant="body2" sx={{ fontSize: { xs: '0.875rem', sm: '1rem' } }}>
                        {shiftInfo.startTime} - {shiftInfo.endTime}
                      </Typography>
                      {workPosition && (
                        <Chip
                          icon={<LocationIcon />}
                          label={workPosition.name}
                          size="small"
                          sx={{
                            bgcolor: workPosition.color || 'rgba(255,255,255,0.2)',
                            color: 'white',
                            fontWeight: 'bold'
                          }}
                        />
                      )}
                    </Stack>
                  </>
                  );
                })() : (
                  <Typography
                    variant="h4"
                    fontWeight="bold"
                    sx={{ my: 0.5, fontSize: { xs: '1.25rem', sm: '1.5rem', md: '2rem' } }}
                  >
                    Zi Libera
                  </Typography>
                )}
              </Box>
            </Stack>
          </Grid>
          <Grid size={{ xs: 12, md: 6 }}>
            <Paper sx={{ p: { xs: 1.5, sm: 2 }, bgcolor: 'rgba(255,255,255,0.1)' }}>
              <Typography variant="subtitle2" sx={{ mb: 1.5, opacity: 0.8, fontSize: { xs: '0.7rem', sm: '0.875rem' } }}>
                Sumar Luna {MONTH_NAMES[currentMonth - 1]}
              </Typography>
              <Grid container spacing={{ xs: 1, sm: 2 }}>
                <Grid size={{ xs: 6, sm: 2 }}>
                  <Typography variant="h5" fontWeight="bold" sx={{ fontSize: { xs: '1rem', sm: '1.25rem' } }}>{totalHours}h</Typography>
                  <Typography variant="caption" sx={{ fontSize: { xs: '0.55rem', sm: '0.7rem' } }}>Total Ore</Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 2 }}>
                  <Typography variant="h5" fontWeight="bold" sx={{ fontSize: { xs: '1rem', sm: '1.25rem' } }}>{monthlyHoursNorm}h</Typography>
                  <Typography variant="caption" sx={{ fontSize: { xs: '0.55rem', sm: '0.7rem' } }}>Norma</Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 2 }}>
                  <Typography
                    variant="h5"
                    fontWeight="bold"
                    sx={{
                      fontSize: { xs: '1rem', sm: '1.25rem' },
                      color: hoursDifference > 0 ? '#ff6b6b' : hoursDifference < 0 ? '#ffd93d' : '#69db7c',
                    }}
                  >
                    {hoursDifference > 0 ? `+${hoursDifference}` : hoursDifference}h
                  </Typography>
                  <Typography variant="caption" sx={{ fontSize: { xs: '0.55rem', sm: '0.7rem' } }}>Diferenta</Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 2 }}>
                  <Typography variant="h5" fontWeight="bold" sx={{ fontSize: { xs: '1rem', sm: '1.25rem' } }}>{totalShifts}</Typography>
                  <Typography variant="caption" sx={{ fontSize: { xs: '0.55rem', sm: '0.7rem' } }}>Total Ture</Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 2 }}>
                  <Typography variant="h5" fontWeight="bold" sx={{ fontSize: { xs: '1rem', sm: '1.25rem' } }}>{dayShifts}</Typography>
                  <Typography variant="caption" sx={{ fontSize: { xs: '0.55rem', sm: '0.7rem' } }}>Ture Zi</Typography>
                </Grid>
                <Grid size={{ xs: 6, sm: 2 }}>
                  <Typography variant="h5" fontWeight="bold" sx={{ fontSize: { xs: '1rem', sm: '1.25rem' } }}>{nightShifts}</Typography>
                  <Typography variant="caption" sx={{ fontSize: { xs: '0.55rem', sm: '0.7rem' } }}>Ture Noapte</Typography>
                </Grid>
              </Grid>
            </Paper>
          </Grid>
        </Grid>
      </Paper>

      {/* Calendar View */}
      <Paper sx={{ p: { xs: 2, sm: 3 } }}>
        {/* Calendar Controls */}
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', md: 'center' }}
          spacing={2}
          sx={{ mb: { xs: 2, sm: 3 } }}
        >
          <Stack direction="row" alignItems="center" justifyContent="center" spacing={{ xs: 1, sm: 2 }}>
            <Tooltip title="Perioada anterioara" arrow>
              <IconButton onClick={() => navigatePeriod('prev')} size={isMobile ? 'small' : 'medium'} aria-label="Perioada anterioara">
                <PrevIcon />
              </IconButton>
            </Tooltip>
            <Typography
              variant="subtitle1"
              fontWeight="600"
              sx={{
                minWidth: { xs: 'auto', sm: 250 },
                textAlign: 'center',
                fontSize: { xs: '0.875rem', sm: '1rem', md: '1.25rem' }
              }}
            >
              {viewMode === 'week'
                ? `${dates[0]?.getDate()} - ${dates[6]?.getDate()} ${MONTH_NAMES[dates[0]?.getMonth()]?.substring(0, 3)}`
                : `${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getFullYear()}`}
            </Typography>
            <Tooltip title="Perioada urmatoare" arrow>
              <IconButton onClick={() => navigatePeriod('next')} size={isMobile ? 'small' : 'medium'} aria-label="Perioada urmatoare">
                <NextIcon />
              </IconButton>
            </Tooltip>
            <Button variant="text" onClick={goToToday} size="small">
              Azi
            </Button>
          </Stack>

          <ToggleButtonGroup
            value={viewMode}
            exclusive
            onChange={(_, value) => value && setViewMode(value)}
            size="small"
            sx={{ alignSelf: { xs: 'center', md: 'auto' } }}
          >
            <ToggleButton value="week" sx={{ px: { xs: 1.5, sm: 2 }, fontSize: { xs: '0.75rem', sm: '0.875rem' } }}>
              Saptamanal
            </ToggleButton>
            <ToggleButton value="month" sx={{ px: { xs: 1.5, sm: 2 }, fontSize: { xs: '0.75rem', sm: '0.875rem' } }}>
              Lunar
            </ToggleButton>
          </ToggleButtonGroup>
        </Stack>

        {/* Week Day Headers (for month view) */}
        {viewMode === 'month' && (
          <Grid container sx={{ mb: 1 }}>
            {DAY_NAMES.map((day, index) => (
              <Grid size={{ xs: 12 / 7 }} key={day}>
                <Typography
                  variant="caption"
                  textAlign="center"
                  color={index === 0 || index === 6 ? 'error.main' : 'text.secondary'}
                  fontWeight="medium"
                  sx={{ display: 'block', fontSize: { xs: '0.65rem', sm: '0.75rem' } }}
                >
                  {day}
                </Typography>
              </Grid>
            ))}
          </Grid>
        )}

        {/* Calendar Grid */}
        {viewMode === 'month' ? (
          <Grid container spacing={0.5}>
            {/* Empty cells for first week alignment - week starts on Sunday (getDay() = 0) */}
            {Array.from({ length: dates[0]?.getDay() || 0 }).map((_, i) => (
              <Grid size={{ xs: 12 / 7 }} key={`empty-${i}`}>
                <Box sx={{ p: 0.5, minHeight: { xs: 60, sm: 80, md: 100 } }} />
              </Grid>
            ))}
            {dates.map((date) => {
              const assignment = getAssignmentForDate(date);
              const today = isToday(date);
              const isWeekend = date.getDay() === 0 || date.getDay() === 6;

              return (
                <Grid size={{ xs: 12 / 7 }} key={date.toISOString()}>
                  <Card
                    sx={{
                      minHeight: { xs: 60, sm: 80, md: 100 },
                      border: today ? '2px solid' : '1px solid',
                      borderColor: today ? 'primary.main' : 'rgba(255, 255, 255, 0.10)',
                      // Use slate dark surfaces — shift color comes from chip inside
                      bgcolor: today
                        ? 'rgba(59, 130, 246, 0.16)'
                        : isWeekend
                        ? 'rgba(239, 68, 68, 0.08)'
                        : 'rgba(255, 255, 255, 0.03)',
                      transition: 'all 0.2s',
                      '&:hover': { boxShadow: 2 },
                    }}
                  >
                    <CardContent sx={{ p: { xs: 0.5, sm: 1 }, '&:last-child': { pb: { xs: 0.5, sm: 1 } } }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography
                          variant="body2"
                          fontWeight={today ? 'bold' : 'medium'}
                          color={isWeekend && !assignment ? 'error.main' : 'text.primary'}
                          sx={{ fontSize: { xs: '0.7rem', sm: '0.875rem' } }}
                        >
                          {date.getDate()}
                        </Typography>
                        {today && !isTablet && (
                          <Chip label="Azi" size="small" color="primary" sx={{ height: 16, fontSize: '0.6rem' }} />
                        )}
                      </Stack>

                      {assignment ? (() => {
                        const shiftInfo = getShiftInfoFromNotes(assignment.notes);
                        const workPosition = assignment.workPosition;
                        return (
                        <Box sx={{ mt: 0.5 }}>
                          <Chip
                            size="small"
                            label={isTablet ? shiftInfo.code : shiftInfo.name}
                            sx={{
                              fontSize: { xs: '0.6rem', md: '0.7rem' },
                              height: { xs: 20, sm: 22 },
                              bgcolor: shiftInfo.color,
                              color: '#fff',
                              fontWeight: 700,
                              maxWidth: '100%',
                              // Codurile de 3 caractere (ex: Z10) trebuie sa incapa in celula de pe telefon
                              '& .MuiChip-label': { px: { xs: 0.35, md: 0.75 } },
                            }}
                          />
                          {!isTablet && shiftInfo.startTime && (
                            <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 0.5, fontSize: '0.65rem' }}>
                              {shiftInfo.startTime}
                            </Typography>
                          )}
                          {workPosition && (
                            <Chip
                              size="small"
                              label={workPosition.shortName || workPosition.name?.substring(0, 4)}
                              sx={{
                                mt: 0.5,
                                bgcolor: workPosition.color || '#1976d2',
                                color: 'white',
                                fontSize: { xs: '0.55rem', sm: '0.6rem' },
                                height: { xs: 16, sm: 18 },
                                fontWeight: 'bold'
                              }}
                            />
                          )}
                        </Box>
                        );
                      })() : (
                        <Box sx={{ mt: 0.5, textAlign: 'center' }}>
                          <Typography variant="caption" color="text.disabled" sx={{ fontSize: { xs: '0.6rem', sm: '0.75rem' } }}>
                            -
                          </Typography>
                        </Box>
                      )}
                    </CardContent>
                  </Card>
                </Grid>
              );
            })}
          </Grid>
        ) : (
          // Week View - More detailed
          <Stack spacing={2}>
            {dates.map((date) => {
              const assignment = getAssignmentForDate(date);
              const today = isToday(date);

              return (
                <Paper
                  key={date.toISOString()}
                  elevation={today ? 4 : 1}
                  sx={{
                    p: 2,
                    border: today ? '2px solid' : '1px solid',
                    borderColor: today ? 'primary.main' : 'rgba(255, 255, 255, 0.10)',
                    bgcolor: today ? 'rgba(59, 130, 246, 0.16)' : 'background.paper',
                  }}
                >
                  <Grid container alignItems="center" spacing={2}>
                    <Grid size={{ xs: 3, md: 2 }}>
                      <Box sx={{ textAlign: 'center' }}>
                        <Typography variant="caption" color="text.secondary">
                          {DAY_NAMES_FULL[date.getDay()]}
                        </Typography>
                        <Typography variant="h4" fontWeight="bold" color={today ? 'primary.main' : 'text.primary'}>
                          {date.getDate()}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {MONTH_NAMES[date.getMonth()]}
                        </Typography>
                      </Box>
                    </Grid>
                    <Grid size={{ xs: 9, md: 10 }}>
                      {assignment ? (() => {
                        const shiftInfo = getShiftInfoFromNotes(assignment.notes);
                        const workPosition = assignment.workPosition;
                        return (
                        <Stack direction="row" alignItems="center" spacing={3}>
                          <Avatar
                            sx={{
                              bgcolor: shiftInfo.isNightShift
                                ? 'info.main'
                                : 'warning.main',
                              width: 56,
                              height: 56,
                            }}
                          >
                            {shiftInfo.isNightShift ? (
                              <NightIcon sx={{ fontSize: 28 }} />
                            ) : (
                              <DayIcon sx={{ fontSize: 28 }} />
                            )}
                          </Avatar>
                          <Box sx={{ flex: 1 }}>
                            <Typography variant="h6" fontWeight="medium">
                              {shiftInfo.name}
                            </Typography>
                            <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" sx={{ gap: 1 }}>
                              {shiftInfo.startTime && (
                                <Chip
                                  icon={<TimeIcon />}
                                  label={`${shiftInfo.startTime} - ${shiftInfo.endTime}`}
                                  size="small"
                                  variant="outlined"
                                />
                              )}
                              {shiftInfo.hours > 0 && (
                                <Chip
                                  icon={<HoursIcon />}
                                  label={`${shiftInfo.hours}h`}
                                  size="small"
                                  variant="outlined"
                                />
                              )}
                              <Chip
                                label={shiftInfo.isNightShift ? 'Noapte' : 'Zi'}
                                size="small"
                                color={shiftInfo.isNightShift ? 'info' : 'warning'}
                              />
                              {workPosition && (
                                <Chip
                                  icon={<LocationIcon />}
                                  label={workPosition.name}
                                  size="small"
                                  sx={{
                                    bgcolor: workPosition.color || '#1976d2',
                                    color: 'white',
                                    fontWeight: 'bold',
                                    '& .MuiChip-icon': { color: 'white' }
                                  }}
                                />
                              )}
                            </Stack>
                          </Box>
                        </Stack>
                        );
                      })() : (
                        <Stack direction="row" alignItems="center" spacing={2}>
                          <Avatar sx={{ bgcolor: 'grey.200', width: 56, height: 56 }}>
                            <NoShiftIcon sx={{ color: 'grey.500', fontSize: 28 }} />
                          </Avatar>
                          <Typography variant="h6" color="text.secondary">
                            Zi Libera
                          </Typography>
                        </Stack>
                      )}
                    </Grid>
                  </Grid>
                </Paper>
              );
            })}
          </Stack>
        )}

        {/* Colegi de tura la Dispecerat — vizibil in ambele moduri, pe toata latimea.
            Lista pe zi, chip-urile se aranjeaza pe randuri (fara overflow). */}
        {colleagueDays.length > 0 && (
          <Paper sx={{ p: { xs: 1.5, sm: 2 } }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
              <ColleaguesIcon color="primary" fontSize={isMobile ? 'small' : 'medium'} />
              <Typography variant={isMobile ? 'subtitle1' : 'h6'} fontWeight={600}>
                Cu cine esti pe tura — Dispecerat
              </Typography>
            </Stack>
            <Stack divider={<Divider flexItem />} spacing={1.25}>
              {colleagueDays.map((day) => (
                <Box
                  key={day.date}
                  sx={{
                    display: 'flex',
                    flexDirection: { xs: 'column', sm: 'row' },
                    gap: { xs: 0.5, sm: 1.5 },
                    alignItems: { xs: 'stretch', sm: 'flex-start' },
                  }}
                >
                  <Box sx={{ width: { xs: '100%', sm: 150 }, flexShrink: 0 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {day.label}
                    </Typography>
                    {day.myShiftCode && (
                      <Typography variant="caption" color="text.secondary">
                        Tura ta: {day.myShiftCode === 'N' ? 'Noapte' : 'Zi'}
                      </Typography>
                    )}
                  </Box>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ flex: 1, minWidth: 0 }}>
                    {day.others.length > 0 ? (
                      day.others.map((c, i) => (
                        <Chip
                          key={`${c.userName}-${i}`}
                          size="small"
                          variant="outlined"
                          color={c.shiftCode === 'N' ? 'info' : 'warning'}
                          label={c.shiftCode ? `${c.userName} · ${c.shiftCode === 'N' ? 'Noapte' : 'Zi'}` : c.userName}
                          sx={{ maxWidth: '100%', '& .MuiChip-label': { whiteSpace: 'normal' } }}
                        />
                      ))
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        Doar tu in aceasta zi
                      </Typography>
                    )}
                  </Stack>
                </Box>
              ))}
            </Stack>
          </Paper>
        )}

        {/* Legend */}
        <Box sx={{ mt: { xs: 2, sm: 3 }, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
          <Stack
            direction="row"
            spacing={{ xs: 2, sm: 4 }}
            justifyContent="center"
            flexWrap="wrap"
            sx={{ gap: { xs: 1, sm: 0 } }}
          >
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Avatar sx={{ width: { xs: 20, sm: 24 }, height: { xs: 20, sm: 24 }, bgcolor: 'warning.main' }}>
                <DayIcon sx={{ fontSize: { xs: 12, sm: 14 } }} />
              </Avatar>
              <Typography variant="caption" sx={{ fontSize: { xs: '0.65rem', sm: '0.75rem' } }}>Zi</Typography>
            </Stack>
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Avatar sx={{ width: { xs: 20, sm: 24 }, height: { xs: 20, sm: 24 }, bgcolor: 'info.main' }}>
                <NightIcon sx={{ fontSize: { xs: 12, sm: 14 } }} />
              </Avatar>
              <Typography variant="caption" sx={{ fontSize: { xs: '0.65rem', sm: '0.75rem' } }}>Noapte</Typography>
            </Stack>
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Avatar sx={{ width: { xs: 20, sm: 24 }, height: { xs: 20, sm: 24 }, bgcolor: 'grey.200' }}>
                <NoShiftIcon sx={{ fontSize: { xs: 12, sm: 14 }, color: 'grey.500' }} />
              </Avatar>
              <Typography variant="caption" sx={{ fontSize: { xs: '0.65rem', sm: '0.75rem' } }}>Liber</Typography>
            </Stack>
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Box sx={{ width: { xs: 20, sm: 24 }, height: { xs: 20, sm: 24 }, border: '2px solid', borderColor: 'primary.main', borderRadius: 1 }} />
              <Typography variant="caption" sx={{ fontSize: { xs: '0.65rem', sm: '0.75rem' } }}>Azi</Typography>
            </Stack>
          </Stack>
        </Box>
      </Paper>

      {/* Monthly Summary */}
      <Paper sx={{ p: { xs: 2, sm: 3 }, mt: { xs: 2, sm: 3 } }}>
        <Typography variant="subtitle1" fontWeight="600" sx={{ mb: 2, fontSize: { xs: '0.875rem', sm: '1rem', md: '1.25rem' } }}>
          Detalii Luna {MONTH_NAMES[currentMonth - 1]} {currentYear}
        </Typography>

        {myAssignments.length > 0 ? (
          <Grid container spacing={{ xs: 1, sm: 3 }}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <List dense sx={{ py: 0 }}>
                <ListItem sx={{ py: { xs: 0.5, sm: 1 } }}>
                  <ListItemIcon sx={{ minWidth: { xs: 36, sm: 56 } }}>
                    <ShiftIcon color="primary" fontSize={isMobile ? 'small' : 'medium'} />
                  </ListItemIcon>
                  <ListItemText
                    primary="Total Ture"
                    secondary={`${totalShifts} ture`}
                    primaryTypographyProps={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}
                    secondaryTypographyProps={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                  />
                </ListItem>
                <ListItem sx={{ py: { xs: 0.5, sm: 1 } }}>
                  <ListItemIcon sx={{ minWidth: { xs: 36, sm: 56 } }}>
                    <HoursIcon color="primary" fontSize={isMobile ? 'small' : 'medium'} />
                  </ListItemIcon>
                  <ListItemText
                    primary="Total Ore"
                    secondary={`${totalHours} ore`}
                    primaryTypographyProps={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}
                    secondaryTypographyProps={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                  />
                </ListItem>
                <ListItem sx={{ py: { xs: 0.5, sm: 1 } }}>
                  <ListItemIcon sx={{ minWidth: { xs: 36, sm: 56 } }}>
                    <DayIcon color="warning" fontSize={isMobile ? 'small' : 'medium'} />
                  </ListItemIcon>
                  <ListItemText
                    primary="Ture de Zi"
                    secondary={`${dayShifts} ture`}
                    primaryTypographyProps={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}
                    secondaryTypographyProps={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                  />
                </ListItem>
              </List>
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <List dense sx={{ py: 0 }}>
                <ListItem sx={{ py: { xs: 0.5, sm: 1 } }}>
                  <ListItemIcon sx={{ minWidth: { xs: 36, sm: 56 } }}>
                    <NightIcon color="info" fontSize={isMobile ? 'small' : 'medium'} />
                  </ListItemIcon>
                  <ListItemText
                    primary="Ture de Noapte"
                    secondary={`${nightShifts} ture`}
                    primaryTypographyProps={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}
                    secondaryTypographyProps={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                  />
                </ListItem>
                <ListItem sx={{ py: { xs: 0.5, sm: 1 } }}>
                  <ListItemIcon sx={{ minWidth: { xs: 36, sm: 56 } }}>
                    <NoShiftIcon color="action" fontSize={isMobile ? 'small' : 'medium'} />
                  </ListItemIcon>
                  <ListItemText
                    primary="Zile Libere"
                    secondary={`${new Date(currentYear, currentMonth, 0).getDate() - totalShifts} zile`}
                    primaryTypographyProps={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}
                    secondaryTypographyProps={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                  />
                </ListItem>
                <ListItem sx={{ py: { xs: 0.5, sm: 1 } }}>
                  <ListItemIcon sx={{ minWidth: { xs: 36, sm: 56 } }}>
                    <TimeIcon color="action" fontSize={isMobile ? 'small' : 'medium'} />
                  </ListItemIcon>
                  <ListItemText
                    primary="Medie Ore/Tura"
                    secondary={totalShifts > 0 ? `${(totalHours / totalShifts).toFixed(1)} ore` : 'N/A'}
                    primaryTypographyProps={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}
                    secondaryTypographyProps={{ fontSize: { xs: '0.7rem', sm: '0.75rem' } }}
                  />
                </ListItem>
              </List>
            </Grid>
          </Grid>
        ) : (
          <Alert severity="info" sx={{ fontSize: { xs: '0.75rem', sm: '0.875rem' } }}>
            Nu ai ture programate pentru luna {MONTH_NAMES[currentMonth - 1]} {currentYear}.
          </Alert>
        )}
      </Paper>
    </Box>
  );
};

export default memo(MySchedulePage);
