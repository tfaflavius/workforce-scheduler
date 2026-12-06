import { useRealtimeEvents } from '../../hooks/useRealtimeEvents';
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useGetChatUnreadCountQuery } from '../../store/api/chat.api';
import { useScrollRestoration } from '../../hooks/useScrollRestoration';
import { usePullToRefresh } from '../../hooks/usePullToRefresh';
import {
  Box,
  Drawer,
  AppBar,
  Toolbar,
  List,
  Typography,
  Divider,
  Button,
  IconButton,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
  useTheme,
  useMediaQuery,
  Chip,
  alpha,
  Fade,
  Fab,
  Zoom,
  CircularProgress,
} from '@mui/material';
import { BRAND_GRADIENT, BRAND_GRADIENT_SOFT } from '../../theme/brand';
import {
  Menu as MenuIcon,
  Dashboard as DashboardIcon,
  CalendarMonth as CalendarIcon,
  ExitToApp as LogoutIcon,
  ChevronLeft as ChevronLeftIcon,
  Schedule as ScheduleIcon,
  Person as PersonIcon,
  Settings as SettingsIcon,
  People as PeopleIcon,
  Assessment as ReportIcon,
  SwapHoriz as SwapIcon,
  BeachAccess as BeachIcon,
  LocalParking as ParkingIcon,
  Layers as LayersIcon,
  Celebration as HolidayIcon,
  AccessTime as TimeRequestIcon,
  Forum as ChatIcon,
  Accessible as HandicapIcon,
  Home as HomeIcon,
  Description as DailyReportIcon,
  Receipt as ReceiptIcon,
  ConfirmationNumber as MeterIcon,
  ShoppingCart as ShoppingIcon,
  BarChart as RevenueIcon,
  Timer as TimerIcon,
  ReportProblem as ReportProblemIcon,
  Security as SecurityIcon,
  EditNote as EditRequestsIcon,
  KeyboardArrowUp as ArrowUpIcon,
  Inventory as InventoryIcon,
  PhoneIphone as MobileDeviceIcon,
  ArrowBack as ArrowBackIcon,
  NotificationsActive as DeliveryIcon,
} from '@mui/icons-material';
import {
  Groups as GroupsIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  FiberManualRecord as DotIcon,
  DarkMode as DarkModeIcon,
  LightMode as LightModeIcon,
} from '@mui/icons-material';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { logoutAsync } from '../../store/slices/auth.slice';
import type { UserRole } from '../../types/user.types';
import NotificationBell from '../notifications/NotificationBell';
import GlobalSearch from '../common/GlobalSearch';
import { UserAvatar } from '../common/UserAvatar';
import { useGetDepartmentsQuery } from '../../store/api/departmentsApi';
import { useGetUsersQuery } from '../../store/api/users.api';
import { useGetDashboardStatsQuery } from '../../store/api/dashboard.api';
import { useThemeMode } from '../../contexts/ThemeContext';
import { useSmartPolling } from '../../hooks/useSmartPolling';
import MobileBottomNav from './MobileBottomNav';
import {
  MAINTENANCE_DEPARTMENT_NAME,
  HANDICAP_DEPARTMENT_NAME,
  DOMICILIU_DEPARTMENT_NAME,
  PROCESE_VERBALE_DEPARTMENT_NAME,
  PARCOMETRE_DEPARTMENT_NAME,
  ACHIZITII_DEPARTMENT_NAME,
  DISPECERAT_DEPARTMENT_NAME,
  CONTROL_DEPARTMENT_NAME,
} from '../../constants/departments';
import { getRoleLabel } from '../../utils/roleHelpers';
import { isAdminOrAbove as checkIsAdminOrAbove } from '../../utils/roleHelpers';
import { preloadRoute } from '../../utils/routePreloader';

// Responsive drawer width based on screen size

// Titluri pentru paginile care nu apar in meniul lateral (altfel bara de sus scria "WorkSchedule")
const EXTRA_PAGE_TITLES: Record<string, string> = {
  '/notifications': 'Notificari',
  '/chat': 'Mesaje',
  '/ora-program': 'Ora program',
  '/profile': 'Profil',
  '/leave-requests': 'Concediile Mele',
  '/shift-swaps': 'Schimburi Ture',
  '/my-schedule': 'Programul Meu',
  '/schedules/create': 'Program Nou',
  '/schedules/bulk': 'Programe in Masa',
  '/schedules/pending': 'Programe in Asteptare',
  '/schedules/rejected': 'Programe Respinse',
};

const getDrawerWidth = (isTablet: boolean) => isTablet ? 220 : 260;

interface MenuItem {
  text: string;
  icon: React.ReactNode;
  path: string;
  roles: UserRole[];
  requiresDepartment?: string;
  requiresDepartments?: string[];
  excludeDepartments?: string[];  // Departamente care NU vad acest meniu
}

// Departamente care nu au acces la Schimburi Ture si Programul Meu
const PARKING_ONLY_DEPARTMENTS = [MAINTENANCE_DEPARTMENT_NAME, HANDICAP_DEPARTMENT_NAME, DOMICILIU_DEPARTMENT_NAME];
// Departamente care nu au acces la Schimburi Ture (dar vad Programul Meu)
// Departamentele cu program de birou precompletat automat (07:30-15:30)
const AUTO_SCHEDULE_DEPARTMENTS = [
  PROCESE_VERBALE_DEPARTMENT_NAME,
  ACHIZITII_DEPARTMENT_NAME,
  PARCOMETRE_DEPARTMENT_NAME,
  HANDICAP_DEPARTMENT_NAME,
  DOMICILIU_DEPARTMENT_NAME,
];
const NO_SHIFT_SWAP_DEPARTMENTS = [...PARKING_ONLY_DEPARTMENTS, PROCESE_VERBALE_DEPARTMENT_NAME, PARCOMETRE_DEPARTMENT_NAME, ACHIZITII_DEPARTMENT_NAME];

export const MainLayout = () => {
  const theme = useTheme();
  // Updated breakpoints for modern devices
  const isTablet = useMediaQuery(theme.breakpoints.between('sm', 'lg')); // 430px - 1024px
  const showPermanentDrawer = useMediaQuery(theme.breakpoints.up('lg'));

  const drawerWidth = getDrawerWidth(isTablet);

  // Smart scroll restoration — saves position on leave, restores on back
  useScrollRestoration();

  // Notificari si chat in timp real (semnal de la server -> reincarcare pe loc)
  useRealtimeEvents();

  // Paginile folosite des se descarca discret in fundal dupa ce aplicatia s-a incarcat,
  // ca la apasarea din meniu sa se deschida imediat (fara asteptare pe 4G).
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const run = () => {
      const pages = [
        () => import('../../pages/schedules/SchedulesPage'),
        () => import('../../pages/schedules/MySchedulePage'),
        () => import('../../pages/notifications/NotificationsPage'),
        () => import('../../pages/chat/ChatPage'),
        () => import('../../pages/leave-requests/LeaveRequestsPage'),
        () => import('../../pages/daily-reports/DailyReportsPage'),
        () => import('../../pages/parking/ParkingPage'),
        () => import('../../pages/shift-swaps/ShiftSwapsPage'),
      ];
      // una cate una, ca sa nu concureze cu datele paginii curente
      pages.reduce((p, load) => p.then(() => load().then(() => undefined, () => undefined)), Promise.resolve());
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    const t = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 5000 }) : window.setTimeout(run, 3000);
    return () => {
      if (!w.requestIdleCallback) window.clearTimeout(t);
    };
  }, []);

  const isMobile = useMediaQuery(theme.breakpoints.down('lg'));

  // Pull-to-refresh on mobile — silent background refresh, no full page reload.
  // Triggers the same code path as tab focus (RTK Query refetchOnFocus) so all
  // queries that opt in will refetch in the background. The user sees a small
  // spinner from usePullToRefresh, never a full page jump or scroll reset.
  const handlePullRefresh = useCallback(async () => {
    // Notify any custom listeners
    window.dispatchEvent(new CustomEvent('pull-to-refresh'));
    // Trigger RTK Query refetchOnFocus for all subscribed queries
    window.dispatchEvent(new Event('focus'));
    // Small delay so the pull-to-refresh UI doesn't flash off instantly
    await new Promise(resolve => setTimeout(resolve, 400));
  }, []);

  const { isRefreshing, pullDistance } = usePullToRefresh({
    onRefresh: handlePullRefresh,
    enabled: isMobile,
  });

  // Back-to-top FAB visibility
  const [showScrollTop, setShowScrollTop] = useState(false);
  const handleScrollCheck = useCallback(() => {
    setShowScrollTop(window.scrollY > 300);
  }, []);
  useEffect(() => {
    window.addEventListener('scroll', handleScrollCheck, { passive: true });
    return () => window.removeEventListener('scroll', handleScrollCheck);
  }, [handleScrollCheck]);
  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const [deptOpen, setDeptOpen] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    Principal: true,
    Operatiuni: false,
    Administrare: false,
    Parcari: false,
    Altele: false,
  });

  const toggleSection = (label: string) => {
    setOpenSections((prev) => ({ ...prev, [label]: !prev[label] }));
  };

  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useAppDispatch();
  const { user } = useAppSelector((state) => state.auth);
  const { mode, toggleTheme } = useThemeMode();

  // Departments data for sidebar (ADMIN or MASTER_ADMIN)
  const isAdmin = checkIsAdminOrAbove(user?.role);
  const { data: departments } = useGetDepartmentsQuery(undefined, { skip: !isAdmin });
  const { data: allUsers } = useGetUsersQuery(undefined, { skip: !isAdmin });
  const dashboardPollingInterval = useSmartPolling(60000);
  const { data: dashboardStats } = useGetDashboardStatsQuery(undefined, {
    skip: !isAdmin,
    skipPollingIfUnfocused: true, pollingInterval: dashboardPollingInterval,
  });

  // Mesaje necitite in chat (toti utilizatorii)
  const { data: chatUnread } = useGetChatUnreadCountQuery(undefined, {
    skip: !user,
    skipPollingIfUnfocused: true, pollingInterval: 30000,
  });

  // Badge counts for nav items (admin only + chat pentru toti)
  const navBadges = useMemo((): Record<string, number> => {
    const chat = { '/chat': chatUnread?.count || 0 };
    if (!dashboardStats) return chat;
    return {
      ...chat,
      '/admin/shift-swaps': dashboardStats.shiftSwaps?.pendingAdmin || 0,
      '/admin/leave-requests': dashboardStats.leaveRequests?.pending || 0,
      '/admin/edit-requests': dashboardStats.parking?.pendingEditRequests || 0,
      '/schedules': dashboardStats.schedules?.pending || 0,
    };
  }, [dashboardStats, chatUnread]);

  // Count users per department (memoized)
  const deptUserCounts = useMemo(() =>
    allUsers?.reduce((acc, u) => {
      if (u.departmentId && u.isActive) {
        acc[u.departmentId] = (acc[u.departmentId] || 0) + 1;
      }
      return acc;
    }, {} as Record<string, number>) || {},
  [allUsers]);

  const handleDrawerToggle = () => {
    setMobileOpen(!mobileOpen);
  };

  const handleProfileMenuOpen = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleProfileMenuClose = () => {
    setAnchorEl(null);
  };

  const handleLogout = () => {
    dispatch(logoutAsync());
    navigate('/login');
  };

  const handleNavigate = (path: string) => {
    navigate(path);
    if (!showPermanentDrawer) {
      setMobileOpen(false);
    }
  };

  const menuItems: MenuItem[] = useMemo(() => [
    {
      text: 'Dashboard',
      icon: <DashboardIcon />,
      path: '/dashboard',
      roles: ['ADMIN', 'MANAGER', 'USER'],
    },
    {
      text: 'Programul Meu',
      icon: <ScheduleIcon />,
      path: '/my-schedule',
      roles: ['USER', 'MANAGER'],
      excludeDepartments: PARKING_ONLY_DEPARTMENTS,
    },
    {
      text: 'Schimburi Ture',
      icon: <SwapIcon />,
      path: '/shift-swaps',
      roles: ['USER', 'MANAGER'],
      excludeDepartments: NO_SHIFT_SWAP_DEPARTMENTS,
    },
    {
      text: 'Concedii',
      icon: <BeachIcon />,
      path: '/leave-requests',
      roles: ['USER', 'MANAGER'],
    },
    {
      text: 'Mesaje',
      icon: <ChatIcon />,
      path: '/chat',
      roles: ['ADMIN', 'MANAGER', 'USER', 'RESURSE_UMANE'],
    },
    {
      text: 'Ora program',
      icon: <TimeRequestIcon />,
      path: '/ora-program',
      roles: ['ADMIN', 'MANAGER', 'USER'],
    },
    {
      text: 'Sarbatori',
      icon: <HolidayIcon />,
      path: '/sarbatori',
      roles: ['ADMIN', 'MANAGER', 'USER'],
    },
    {
      text: 'Raport Zilnic',
      icon: <DailyReportIcon />,
      path: '/daily-reports',
      roles: ['ADMIN', 'MANAGER', 'USER'],
    },
    {
      text: 'Programe',
      icon: <CalendarIcon />,
      path: '/schedules',
      roles: ['ADMIN', 'MANAGER', 'RESURSE_UMANE'],
    },
    {
      text: 'Gestionare Schimburi',
      icon: <SwapIcon />,
      path: '/admin/shift-swaps',
      roles: ['ADMIN'],
    },
    {
      text: 'Gestionare Concedii',
      icon: <BeachIcon />,
      path: '/admin/leave-requests',
      roles: ['ADMIN', 'MANAGER'],
    },
    {
      text: 'Rapoarte',
      icon: <ReportIcon />,
      path: '/reports',
      roles: ['ADMIN'],
    },
    {
      text: 'Utilizatori',
      icon: <PeopleIcon />,
      path: '/users',
      roles: ['ADMIN'],
    },
    {
      text: 'Parcari Etajate',
      icon: <ParkingIcon />,
      path: '/parking',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [DISPECERAT_DEPARTMENT_NAME, MAINTENANCE_DEPARTMENT_NAME],
      excludeDepartments: [HANDICAP_DEPARTMENT_NAME, DOMICILIU_DEPARTMENT_NAME],
    },
    {
      text: 'Locuri pe Nivele',
      icon: <LayersIcon />,
      path: '/parking/nivele',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [DISPECERAT_DEPARTMENT_NAME, MAINTENANCE_DEPARTMENT_NAME],
      excludeDepartments: [HANDICAP_DEPARTMENT_NAME, DOMICILIU_DEPARTMENT_NAME],
    },
    {
      text: 'Parcari Handicap',
      icon: <HandicapIcon />,
      path: '/parking/handicap',
      roles: ['ADMIN', 'USER'],
      requiresDepartments: [MAINTENANCE_DEPARTMENT_NAME, HANDICAP_DEPARTMENT_NAME, DOMICILIU_DEPARTMENT_NAME],
    },
    {
      text: 'Parcari Domiciliu',
      icon: <HomeIcon />,
      path: '/parking/domiciliu',
      roles: ['ADMIN', 'USER'],
      requiresDepartments: [MAINTENANCE_DEPARTMENT_NAME, HANDICAP_DEPARTMENT_NAME, DOMICILIU_DEPARTMENT_NAME],
    },
    {
      text: 'PV / Facturare',
      icon: <ReceiptIcon />,
      path: '/procese-verbale',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [PROCESE_VERBALE_DEPARTMENT_NAME, CONTROL_DEPARTMENT_NAME, MAINTENANCE_DEPARTMENT_NAME],
    },
    {
      text: 'Parcometre',
      icon: <MeterIcon />,
      path: '/parcometre',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [PARCOMETRE_DEPARTMENT_NAME],
    },
    {
      text: 'Achizitii',
      icon: <ShoppingIcon />,
      path: '/achizitii',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [ACHIZITII_DEPARTMENT_NAME],
    },
    {
      text: 'Incasari/Cheltuieli',
      icon: <RevenueIcon />,
      path: '/incasari-cheltuieli',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [ACHIZITII_DEPARTMENT_NAME],
    },
    {
      text: 'Control Sesizari',
      icon: <ReportProblemIcon />,
      path: '/control-sesizari',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [CONTROL_DEPARTMENT_NAME, MAINTENANCE_DEPARTMENT_NAME],
    },
    {
      text: 'Stoc Echipamente',
      icon: <InventoryIcon />,
      path: '/stoc-echipamente',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [PARCOMETRE_DEPARTMENT_NAME, MAINTENANCE_DEPARTMENT_NAME],
    },
    {
      text: 'Dispozitive Mobile',
      icon: <MobileDeviceIcon />,
      path: '/dispozitive-mobile',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [ACHIZITII_DEPARTMENT_NAME, PARCOMETRE_DEPARTMENT_NAME],
    },
    {
      text: 'Note Constatare',
      icon: <DailyReportIcon />,
      path: '/note-constatare',
      roles: ['ADMIN', 'MANAGER', 'USER'],
      requiresDepartments: [PARCOMETRE_DEPARTMENT_NAME],
    },
    {
      text: 'Monitorizare Pontaj',
      icon: <TimerIcon />,
      path: '/admin/pontaj',
      roles: ['ADMIN'],
    },
    {
      text: 'Cereri de Editare',
      icon: <EditRequestsIcon />,
      path: '/admin/edit-requests',
      roles: ['ADMIN'],
    },
    {
      text: 'Livrare Notificari',
      icon: <DeliveryIcon />,
      path: '/admin/notificari',
      roles: ['ADMIN', 'MANAGER'],
    },
    {
      text: 'Permisiuni',
      icon: <SecurityIcon />,
      path: '/admin/permissions',
      roles: ['MASTER_ADMIN'],
    },
  ], []);

  const filteredMenuItems = useMemo(() => menuItems.filter((item) => {
    if (!user) return false;
    // MASTER_ADMIN can see items marked for ADMIN (hierarchical)
    const roleMatches = item.roles.includes(user.role) ||
      (user.role === 'MASTER_ADMIN' && item.roles.includes('ADMIN'));
    if (!roleMatches) return false;

    const userDepartment = user.department?.name || '';

    // Admin si Master Admin vad tot
    if (user.role === 'ADMIN' || user.role === 'MASTER_ADMIN') return true;

    // Resurse Umane: vede doar itemele care il listeaza explicit (ex: Programe),
    // fara restrictii de departament (scope-ul se aplica pe date, in backend).
    if (user.role === 'RESURSE_UMANE') return true;

    // Manager vede tot EXCEPTAND daca exista excludeDepartments
    if (user.role === 'MANAGER') {
      if (item.excludeDepartments && item.excludeDepartments.includes(userDepartment)) {
        return false;
      }
      return true;
    }

    // Ora program: doar angajatii cu program fix automat
    if (item.path === '/ora-program') {
      return !!user.autoScheduleStart || AUTO_SCHEDULE_DEPARTMENTS.includes(userDepartment);
    }

    // Sarbatori: orice angajat care are un departament (fiecare vede doar grupul lui)
    if (item.path === '/sarbatori') return !!user.department;

    // USER - verificari multiple
    // 1. Verifica excludeDepartments - daca departamentul user-ului e exclus, nu vede
    if (item.excludeDepartments && item.excludeDepartments.includes(userDepartment)) {
      return false;
    }

    // 2. Check for multiple allowed departments
    if (item.requiresDepartments) {
      return item.requiresDepartments.includes(userDepartment);
    }

    // 3. Legacy single department check
    if (item.requiresDepartment) {
      return userDepartment === item.requiresDepartment;
    }

    return true;
  }), [user]);

  const getRoleColor = (role: UserRole) => {
    switch (role) {
      case 'MASTER_ADMIN':
        return 'secondary';
      case 'ADMIN':
        return 'error';
      case 'MANAGER':
        return 'warning';
      case 'USER':
        return 'info';
      default:
        return 'default';
    }
  };

  const drawer = (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: theme.palette.mode === 'light'
          ? `linear-gradient(180deg, ${theme.palette.background.paper} 0%, ${theme.palette.background.default} 100%)`
          : `linear-gradient(180deg, ${theme.palette.background.paper} 0%, ${theme.palette.background.default} 100%)`,
      }}
    >
      {/* Logo */}
      <Box
        sx={{
          p: { xs: 1.5, sm: 2 },
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: { xs: 56, sm: 64 },
        }}
      >
        <Box
          role="button"
          tabIndex={0}
          aria-label="Navigheaza la Dashboard"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            cursor: 'pointer',
            transition: 'transform 0.2s ease',
            '&:hover': {
              transform: 'scale(1.02)',
            },
          }}
          onClick={() => handleNavigate('/dashboard')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleNavigate('/dashboard');
            }
          }}
        >
          <Box
            sx={{
              width: { xs: 36, sm: 40 },
              height: { xs: 36, sm: 40 },
              borderRadius: 2,
              background: BRAND_GRADIENT,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: `0 4px 12px ${alpha(theme.palette.primary.main, 0.3)}`,
              border: '1px solid rgba(255, 255, 255, 0.15)',
            }}
          >
            <CalendarIcon sx={{ fontSize: { xs: 20, sm: 24 }, color: 'white' }} />
          </Box>
          <Typography
            variant="h6"
            sx={{
              fontWeight: 700,
              fontSize: { xs: '1rem', sm: '1.1rem' },
              background: BRAND_GRADIENT,
              backgroundClip: 'text',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            WorkSchedule
          </Typography>
        </Box>
        {!showPermanentDrawer && (
          <IconButton
            onClick={handleDrawerToggle}
            aria-label="Inchide meniul"
            sx={{
              bgcolor: alpha(theme.palette.primary.main, 0.1),
              '&:hover': {
                bgcolor: alpha(theme.palette.primary.main, 0.2),
              },
            }}
          >
            <ChevronLeftIcon />
          </IconButton>
        )}
      </Box>

      <Divider sx={{ opacity: 0.6 }} />

      {/* User Info */}
      <Box
        sx={{
          p: { xs: 1.5, sm: 2 },
          background: alpha(theme.palette.primary.main, 0.04),
          backdropFilter: 'blur(8px)',
          borderBottom: `1px solid ${alpha(theme.palette.divider, 0.08)}`,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <UserAvatar name={user?.fullName} size="large" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography
              variant="subtitle2"
              sx={{
                fontWeight: 600,
                fontSize: { xs: '0.85rem', sm: '0.95rem' },
                lineHeight: 1.3,
              }}
              noWrap
            >
              {user?.fullName || 'Utilizator'}
            </Typography>
            <Chip
              label={getRoleLabel(user?.role || 'USER')}
              color={getRoleColor(user?.role || 'USER')}
              size="small"
              sx={{
                mt: 0.5,
                height: { xs: 20, sm: 22 },
                fontSize: { xs: '0.7rem', sm: '0.7rem' },
                fontWeight: 600,
                '& .MuiChip-label': {
                  px: 1,
                },
              }}
            />
          </Box>
        </Box>
      </Box>

      <Divider sx={{ opacity: 0.6 }} />

      {/* Navigation */}
      <List
        sx={{
          flex: 1,
          py: 1,
          px: { xs: 0.5, sm: 1 },
          overflowY: 'auto',
          overflowX: 'hidden',
          '&::-webkit-scrollbar': {
            width: 4,
          },
          '&::-webkit-scrollbar-thumb': {
            borderRadius: 2,
            bgcolor: alpha(theme.palette.primary.main, 0.2),
          },
        }}
      >
        {(() => {
          // Define sections with labels and accent colors
          const sections: { label: string; paths: string[]; color: string }[] = [
            { label: 'Principal', paths: ['/dashboard', '/chat', '/my-schedule', '/daily-reports'], color: theme.palette.primary.main },
            { label: 'Operatiuni', paths: ['/shift-swaps', '/leave-requests', '/sarbatori', '/schedules'], color: theme.palette.info.main },
            { label: 'Administrare', paths: ['/admin/shift-swaps', '/admin/leave-requests', '/admin/pontaj', '/admin/edit-requests', '/admin/notificari', '/reports', '/users', '/incasari-cheltuieli', '/admin/permissions'], color: theme.palette.secondary.main },
            { label: 'Parcari', paths: ['/parking', '/parking/handicap', '/parking/domiciliu', '/procese-verbale', '/parcometre', '/achizitii', '/control-sesizari', '/stoc-echipamente', '/note-constatare'], color: theme.palette.success.main },
          ];

          // Group filtered menu items into sections
          const groupedItems: { label: string; color: string; items: typeof filteredMenuItems }[] = [];
          const usedPaths = new Set<string>();

          sections.forEach((section) => {
            const sectionItems = filteredMenuItems.filter(
              (item) => section.paths.includes(item.path) && !usedPaths.has(item.path)
            );
            if (sectionItems.length > 0) {
              sectionItems.forEach((item) => usedPaths.add(item.path));
              groupedItems.push({ label: section.label, color: section.color, items: sectionItems });
            }
          });

          // Any remaining items not in a section
          const remaining = filteredMenuItems.filter((item) => !usedPaths.has(item.path));
          if (remaining.length > 0) {
            groupedItems.push({ label: 'Altele', color: '#64748b', items: remaining });
          }

          let globalIndex = 0;

          return groupedItems.map((group, groupIdx) => {
            const isSectionOpen = openSections[group.label] !== false;
            // Check if any item in this group is active
            const hasActiveItem = group.items.some((item) => location.pathname === item.path);

            return (
              <Box key={group.label}>
                {groupIdx > 0 && <Divider sx={{ my: 1, mx: 1, opacity: 0.4 }} />}
                {/* Collapsible section header */}
                <ListItem disablePadding sx={{ py: 0.25 }}>
                  <ListItemButton
                    onClick={() => toggleSection(group.label)}
                    sx={{
                      borderRadius: 2,
                      mx: 0.5,
                      py: { xs: 0.75, sm: 1 },
                      px: { xs: 1.5, sm: 2 },
                      transition: 'all 0.2s ease-in-out',
                      '&:hover': {
                        bgcolor: 'action.hover',
                      },
                    }}
                  >
                    <ListItemText
                      primary={group.label}
                      primaryTypographyProps={{
                        fontWeight: 700,
                        color: 'text.secondary',
                        textTransform: 'uppercase',
                        letterSpacing: '0.08em',
                        fontSize: '0.68rem',
                        display: 'inline-block',
                      }}
                    />
                    {hasActiveItem && !isSectionOpen && (
                      <Box
                        sx={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          bgcolor: 'primary.main',
                          mr: 1,
                        }}
                      />
                    )}
                    <ExpandMoreIcon
                      sx={{
                        fontSize: '1.2rem',
                        color: 'text.disabled',
                        transform: isSectionOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.25s ease',
                      }}
                    />
                  </ListItemButton>
                </ListItem>
                {/* Collapsible items */}
                {isSectionOpen && (
                  <Fade in={isSectionOpen}>
                    <Box>
                      {group.items.map((item) => {
                        const isActive = location.pathname === item.path;
                        const idx = globalIndex++;
                        return (
                          <Fade in={true} key={item.path} style={{ transitionDelay: `${Math.min(idx * 30, 300)}ms` }}>
                            <ListItem disablePadding sx={{ py: 0.25 }}>
                              <ListItemButton
                                onClick={() => handleNavigate(item.path)}
                                onMouseEnter={() => preloadRoute(item.path)}
                                onFocus={() => preloadRoute(item.path)}
                                sx={{
                                  borderRadius: 3,
                                  mx: 0.5,
                                  py: { xs: 1, sm: 1.25 },
                                  px: { xs: 1.5, sm: 2 },
                                  bgcolor: 'transparent',
                                  color: 'text.primary',
                                  transition: 'all 0.2s ease-in-out',
                                  // Elementul activ: pastila cu gradientul de brand, text alb
                                  ...(isActive && {
                                    background: BRAND_GRADIENT_SOFT,
                                    boxShadow: `0 6px 16px ${alpha(theme.palette.primary.main, 0.32)}`,
                                  }),
                                  '&:hover': {
                                    bgcolor: isActive ? undefined : alpha(theme.palette.primary.main, 0.06),
                                    transform: 'translateX(4px)',
                                  },
                                  '&:active': {
                                    transform: 'translateX(2px)',
                                  },
                                }}
                              >
                                <ListItemIcon
                                  sx={{
                                    color: isActive ? '#fff' : group.color,
                                    minWidth: { xs: 36, sm: 40 },
                                    '& .MuiSvgIcon-root': {
                                      fontSize: { xs: '1.25rem', sm: '1.4rem' },
                                    },
                                  }}
                                >
                                  {item.icon}
                                </ListItemIcon>
                                <ListItemText
                                  primary={item.text}
                                  primaryTypographyProps={{
                                    fontSize: { xs: '0.8rem', sm: '0.875rem' },
                                    fontWeight: isActive ? 700 : 500,
                                    noWrap: true,
                                    color: isActive ? '#fff' : 'text.primary',
                                  }}
                                />
                                {navBadges[item.path] > 0 && (
                                  <Chip
                                    label={navBadges[item.path]}
                                    size="small"
                                    color="error"
                                    sx={{
                                      height: 20,
                                      minWidth: 24,
                                      fontSize: '0.65rem',
                                      fontWeight: 700,
                                      '& .MuiChip-label': { px: 0.5 },
                                      boxShadow: `0 0 8px ${alpha(theme.palette.error.main, 0.3)}`,
                                    }}
                                  />
                                )}
                              </ListItemButton>
                            </ListItem>
                          </Fade>
                        );
                      })}
                    </Box>
                  </Fade>
                )}
              </Box>
            );
          });
        })()}

        {/* Departamente Section - Only for ADMIN and MASTER_ADMIN */}
        {isAdmin && departments && departments.length > 0 && (
          <Box>
            <Divider sx={{ my: 1, mx: 1, opacity: 0.4 }} />
            <ListItem
              disablePadding
              sx={{ py: 0.25 }}
            >
              <ListItemButton
                onClick={() => setDeptOpen(!deptOpen)}
                sx={{
                  borderRadius: 2,
                  mx: 0.5,
                  py: { xs: 0.75, sm: 1 },
                  px: { xs: 1.5, sm: 2 },
                  transition: 'all 0.2s ease-in-out',
                  '&:hover': {
                    bgcolor: alpha('#64748b', 0.06),
                  },
                }}
              >
                <ListItemIcon
                  sx={{
                    color: '#64748b',
                    minWidth: { xs: 36, sm: 40 },
                    '& .MuiSvgIcon-root': {
                      fontSize: { xs: '1.25rem', sm: '1.4rem' },
                    },
                  }}
                >
                  <GroupsIcon />
                </ListItemIcon>
                <ListItemText
                  primary="Departamente"
                  primaryTypographyProps={{
                    fontWeight: 700,
                    color: alpha('#64748b', 0.8),
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    fontSize: '0.65rem',
                  }}
                />
                {deptOpen ? (
                  <ExpandLessIcon sx={{ fontSize: '1.2rem', color: 'text.secondary' }} />
                ) : (
                  <ExpandMoreIcon sx={{ fontSize: '1.2rem', color: 'text.secondary' }} />
                )}
              </ListItemButton>
            </ListItem>

            {deptOpen && (
              <Fade in={deptOpen}>
                <Box sx={{ pl: 1 }}>
                  {[...departments]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((dept) => {
                      const count = deptUserCounts[dept.id] || 0;
                      return (
                        <ListItem key={dept.id} disablePadding sx={{ py: 0.15 }}>
                          <ListItemButton
                            onClick={() => handleNavigate(`/users?department=${dept.id}`)}
                            sx={{
                              borderRadius: 2,
                              mx: 0.5,
                              py: { xs: 0.5, sm: 0.75 },
                              px: { xs: 1.5, sm: 2 },
                              minHeight: 0,
                              transition: 'all 0.2s ease-in-out',
                              '&:hover': {
                                bgcolor: alpha('#64748b', 0.08),
                                transform: 'translateX(4px)',
                              },
                            }}
                          >
                            <DotIcon
                              sx={{
                                fontSize: 8,
                                color: alpha('#64748b', 0.5),
                                mr: 1.5,
                              }}
                            />
                            <ListItemText
                              primary={dept.name}
                              primaryTypographyProps={{
                                fontSize: { xs: '0.75rem', sm: '0.8rem' },
                                fontWeight: 400,
                                noWrap: true,
                                color: 'text.secondary',
                              }}
                            />
                            <Chip
                              label={count}
                              size="small"
                              sx={{
                                height: 20,
                                minWidth: 28,
                                fontSize: '0.65rem',
                                fontWeight: 700,
                                bgcolor: alpha('#64748b', 0.1),
                                color: '#64748b',
                                '& .MuiChip-label': { px: 0.75 },
                              }}
                            />
                          </ListItemButton>
                        </ListItem>
                      );
                    })}
                </Box>
              </Fade>
            )}
          </Box>
        )}
      </List>

      <Divider sx={{ opacity: 0.6 }} />

      {/* Bottom Actions */}
      <List sx={{ py: 1, px: { xs: 0.5, sm: 1 } }}>
        <ListItem disablePadding>
          <ListItemButton
            onClick={() => handleNavigate('/profile')}
            sx={{
              borderRadius: 2,
              mx: 0.5,
              py: { xs: 1, sm: 1.25 },
              transition: 'all 0.2s ease',
              '&:hover': {
                bgcolor: alpha(theme.palette.primary.main, 0.08),
                transform: 'translateX(4px)',
              },
            }}
          >
            <ListItemIcon sx={{ minWidth: { xs: 36, sm: 40 } }}>
              <SettingsIcon sx={{ fontSize: { xs: '1.25rem', sm: '1.4rem' } }} />
            </ListItemIcon>
            <ListItemText
              primary="Profil"
              primaryTypographyProps={{
                fontSize: { xs: '0.8rem', sm: '0.875rem' },
                fontWeight: 500,
              }}
            />
          </ListItemButton>
        </ListItem>
        <ListItem disablePadding>
          <ListItemButton
            onClick={toggleTheme}
            sx={{
              borderRadius: 2,
              mx: 0.5,
              py: { xs: 1, sm: 1.25 },
              transition: 'all 0.2s ease',
              '&:hover': {
                bgcolor: alpha(mode === 'dark' ? theme.palette.warning.main : theme.palette.secondary.main, 0.08),
                transform: 'translateX(4px)',
              },
            }}
          >
            <ListItemIcon sx={{ minWidth: { xs: 36, sm: 40 }, color: mode === 'dark' ? theme.palette.warning.main : theme.palette.secondary.main }}>
              {mode === 'dark' ? (
                <LightModeIcon sx={{ fontSize: { xs: '1.25rem', sm: '1.4rem' } }} />
              ) : (
                <DarkModeIcon sx={{ fontSize: { xs: '1.25rem', sm: '1.4rem' } }} />
              )}
            </ListItemIcon>
            <ListItemText
              primary={mode === 'dark' ? 'Mod Luminos' : 'Mod Intunecat'}
              primaryTypographyProps={{
                fontSize: { xs: '0.8rem', sm: '0.875rem' },
                fontWeight: 500,
              }}
            />
          </ListItemButton>
        </ListItem>
        <ListItem disablePadding>
          <ListItemButton
            onClick={handleLogout}
            sx={{
              borderRadius: 2,
              mx: 0.5,
              py: { xs: 1, sm: 1.25 },
              color: 'error.main',
              transition: 'all 0.2s ease',
              '&:hover': {
                bgcolor: alpha(theme.palette.error.main, 0.08),
                transform: 'translateX(4px)',
              },
            }}
          >
            <ListItemIcon sx={{ minWidth: { xs: 36, sm: 40 }, color: 'error.main' }}>
              <LogoutIcon sx={{ fontSize: { xs: '1.25rem', sm: '1.4rem' } }} />
            </ListItemIcon>
            <ListItemText
              primary="Deconectare"
              primaryTypographyProps={{
                fontSize: { xs: '0.8rem', sm: '0.875rem' },
                fontWeight: 500,
              }}
            />
          </ListItemButton>
        </ListItem>
      </List>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100dvh', bgcolor: 'background.default' }}>
      {/* App Bar */}
      <AppBar
        position="fixed"
        elevation={0}
        sx={{
          width: { lg: `calc(100% - ${drawerWidth}px)` },
          ml: { lg: `${drawerWidth}px` },
          bgcolor: alpha(theme.palette.background.paper, 0.72),
          backdropFilter: 'saturate(180%) blur(16px)',
          WebkitBackdropFilter: 'saturate(180%) blur(16px)',
          color: 'text.primary',
          borderBottom: `1px solid ${alpha(theme.palette.divider, 0.1)}`,
          // Linie fina cu gradientul de brand sub bara de sus
          '&::after': {
            content: '""',
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: -1,
            height: 2,
            background: BRAND_GRADIENT_SOFT,
            opacity: 0.55,
          },
        }}
      >
        <Toolbar
          sx={{
            minHeight: { xs: 56, sm: 64 },
            px: { xs: 1, sm: 1.5, md: 3 },
          }}
        >
          <Tooltip title="Deschide meniul">
            <IconButton
              color="inherit"
              aria-label="Deschide meniul"
              edge="start"
              onClick={handleDrawerToggle}
              sx={{
                mr: { xs: 1, sm: 2 },
                display: { lg: 'none' },
                bgcolor: alpha(theme.palette.primary.main, 0.08),
                '&:hover': {
                  bgcolor: alpha(theme.palette.primary.main, 0.15),
                },
              }}
            >
              <MenuIcon />
            </IconButton>
          </Tooltip>

          <Typography
            variant="h6"
            noWrap
            component="div"
            sx={{
              flexGrow: 1,
              fontSize: { xs: '1rem', sm: '1.1rem', md: '1.25rem' },
              fontWeight: 600,
            }}
          >
            {filteredMenuItems.find((item) => item.path === location.pathname)?.text ||
              EXTRA_PAGE_TITLES[location.pathname] ||
              'WorkSchedule'}
          </Typography>

          {/* Global Search */}
          <GlobalSearch />

          {/* Notifications Bell */}
          <NotificationBell />

          <Tooltip title="Contul meu">
            <IconButton
              onClick={handleProfileMenuOpen}
              sx={{
                p: 0.5,
                ml: { xs: 0.5, sm: 1 },
              }}
            >
              <UserAvatar name={user?.fullName} size="small" sx={{ width: { xs: 32, sm: 36 }, height: { xs: 32, sm: 36 } }} />
            </IconButton>
          </Tooltip>

          <Menu
            anchorEl={anchorEl}
            open={Boolean(anchorEl)}
            onClose={handleProfileMenuClose}
            transformOrigin={{ horizontal: 'right', vertical: 'top' }}
            anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
            PaperProps={{
              sx: {
                mt: 1,
                minWidth: 180,
                borderRadius: 2,
                boxShadow: '0 4px 20px rgba(0, 0, 0, 0.1)',
              },
            }}
          >
            <MenuItem
              onClick={() => { handleNavigate('/profile'); handleProfileMenuClose(); }}
              sx={{ py: 1.5 }}
            >
              <ListItemIcon>
                <PersonIcon fontSize="small" />
              </ListItemIcon>
              Profilul Meu
            </MenuItem>
            <Divider />
            <MenuItem
              onClick={handleLogout}
              sx={{ color: 'error.main', py: 1.5 }}
            >
              <ListItemIcon>
                <LogoutIcon fontSize="small" color="error" />
              </ListItemIcon>
              Deconectare
            </MenuItem>
          </Menu>
        </Toolbar>
      </AppBar>

      {/* Sidebar */}
      <Box
        component="nav"
        sx={{ width: { lg: drawerWidth }, flexShrink: { lg: 0 } }}
      >
        {/* Mobile/Tablet Drawer */}
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={handleDrawerToggle}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: 'block', lg: 'none' },
            '& .MuiDrawer-paper': {
              boxSizing: 'border-box',
              width: { xs: '72vw', sm: drawerWidth },
              maxWidth: 260,
              borderRight: 'none',
            },
          }}
        >
          {drawer}
        </Drawer>

        {/* Desktop Drawer */}
        <Drawer
          variant="permanent"
          sx={{
            display: { xs: 'none', lg: 'block' },
            '& .MuiDrawer-paper': {
              boxSizing: 'border-box',
              width: drawerWidth,
              borderRight: 'none',
            },
          }}
          open
        >
          {drawer}
        </Drawer>
      </Box>

      {/* Main Content */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          // IMPORTANT: Do NOT use `p` shorthand — it generates CSS `padding` which
          // overrides `padding-bottom` at sm/md breakpoints. Use pt/px/pb separately.
          pt: { xs: 1.5, sm: 2, md: 3 },
          px: { xs: 1.5, sm: 2, md: 3 },
          // Bottom padding must exceed MobileBottomNav height (60px + safe-area)
          pb: { xs: 'calc(32px + 60px + env(safe-area-inset-bottom, 0px))', lg: 3 },
          width: { xs: '100%', lg: `calc(100% - ${drawerWidth}px)` },
          mt: { xs: '56px', sm: '64px' },
          // Don't constrain height — let content flow naturally for proper iOS scroll
          minHeight: 0,
          maxWidth: '100%',
          // Smooth scrolling
          scrollBehavior: 'smooth',
          '&::-webkit-scrollbar': {
            width: 8,
          },
          '&::-webkit-scrollbar-thumb': {
            borderRadius: 4,
            bgcolor: alpha(theme.palette.primary.main, 0.2),
          },
        }}
      >
        {/* Pull-to-refresh indicator */}
        {(pullDistance > 0 || isRefreshing) && (
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              height: isRefreshing ? 48 : pullDistance * 0.6,
              overflow: 'hidden',
              transition: isRefreshing ? 'height 0.3s ease' : 'none',
            }}
          >
            <CircularProgress
              size={24}
              sx={{
                opacity: isRefreshing ? 1 : Math.min(pullDistance / 80, 1),
                transform: `rotate(${pullDistance * 3}deg)`,
                color: theme.palette.primary.main,
              }}
            />
          </Box>
        )}

        {/* Back button — hidden on dashboard */}
        {location.pathname !== '/dashboard' && (
          <Fade in={true} timeout={200}>
            <Button
              size="small"
              startIcon={<ArrowBackIcon sx={{ fontSize: { xs: 16, sm: 18 } }} />}
              onClick={() => {
                const segments = location.pathname.split('/').filter(Boolean);
                const parentPath = segments.length > 1
                  ? '/' + segments.slice(0, -1).join('/')
                  : '/dashboard';
                navigate(parentPath);
                setTimeout(() => window.dispatchEvent(new Event('focus')), 100);
              }}
              sx={{
                mb: 1,
                px: { xs: 1.5, sm: 2 },
                py: 0.5,
                textTransform: 'none',
                fontWeight: 500,
                fontSize: { xs: '0.75rem', sm: '0.8rem' },
                color: 'text.secondary',
                borderRadius: 2,
                minHeight: 0,
                '&:hover': {
                  bgcolor: alpha(theme.palette.primary.main, 0.06),
                  color: 'primary.main',
                },
              }}
            >
              Inapoi
            </Button>
          </Fade>
        )}

        <Box
          key={location.pathname}
          sx={{ animation: 'appFadeInUp 0.4s cubic-bezier(0.22, 1, 0.36, 1) both' }}
        >
          <Outlet />
        </Box>
      </Box>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav />

      {/* Back-to-top FAB */}
      <Zoom in={showScrollTop}>
        <Fab
          size="small"
          aria-label="Inapoi sus"
          onClick={scrollToTop}
          sx={{
            position: 'fixed',
            bottom: { xs: 80, sm: 88, lg: 32 }, // Above bottom nav on mobile
            right: { xs: 16, sm: 24, lg: 32 },
            bgcolor: alpha(theme.palette.primary.main, 0.9),
            color: 'white',
            boxShadow: `0 4px 14px ${alpha(theme.palette.primary.main, 0.35)}`,
            '&:hover': {
              bgcolor: theme.palette.primary.main,
              boxShadow: `0 6px 20px ${alpha(theme.palette.primary.main, 0.45)}`,
              transform: 'translateY(-2px)',
            },
            transition: 'all 0.2s ease',
            zIndex: 1190,
          }}
        >
          <ArrowUpIcon />
        </Fab>
      </Zoom>
    </Box>
  );
};

export default React.memo(MainLayout);
