import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import NotificationsNoneOutlinedIcon from '@mui/icons-material/NotificationsNoneOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import {
  Alert,
  AppBar,
  Avatar,
  Badge,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  Divider,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Menu,
  MenuItem,
  Popover,
  Stack,
  Tab,
  Tabs,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { useLocation, useNavigate } from 'react-router-dom';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useColorMode } from '@/app/colorMode';
import { useAuth } from '@/features/auth/AuthContext';
import { useLicenseModules } from '@/features/auth/LicenseModulesContext';
import { getNavItems } from './navigation';
import { realtimeService, type RealtimeNotification } from '@/services/realtime.service';
import { GlobalSearchModal } from '@/components/GlobalSearchModal';
import { showAppToast } from '@/components/AppToast';
import { SyncBadge } from '@/components/SyncBadge';
import { DoctorAvatar, avatarFallbackFromRole } from '@/components/DoctorAvatar';
import { fileToAvatarDataUrl } from '@/utils/avatarImage';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx,
  dialogPaperProps,
} from '@/components/DialogUI';

interface TopbarProps {
  onMenuClick: () => void;
}

export function Topbar({ onMenuClick }: TopbarProps): React.JSX.Element {
  const { mode, toggleColorMode } = useColorMode();
  const isDarkMode = mode === 'dark';
  const theme = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, updateAvatar } = useAuth();
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const modules = useLicenseModules();
  const navItems = user ? getNavItems(user.role, modules) : [];
  const [notificationCount, setNotificationCount] = useState(0);
  const [notifications, setNotifications] = useState<RealtimeNotification[]>([]);
  const [bellAnchor, setBellAnchor] = useState<HTMLElement | null>(null);
  const [avatarAnchor, setAvatarAnchor] = useState<HTMLElement | null>(null);
  const [pwDialogOpen, setPwDialogOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const openSearch = useCallback(() => setSearchOpen(true), []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        openSearch();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSearch]);

  async function handleChangePassword() {
    if (!pwNew || pwNew.length < 6) { setPwError('New password must be at least 6 characters.'); return; }
    if (pwNew !== pwConfirm) { setPwError('Passwords do not match.'); return; }
    setPwLoading(true); setPwError('');
    const result = await window.clinic?.auth.changePassword(user!.id, pwCurrent, pwNew);
    setPwLoading(false);
    if (result?.ok) {
      showAppToast({ type: 'success', message: 'Password changed' });
      setPwDialogOpen(false);
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
    } else {
      setPwError(result?.error ?? 'Failed to change password.');
    }
  }

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const activeIndex = navItems.findIndex(
    (item) => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`),
  );

  useEffect(() => {
    const unsubscribe = realtimeService.onNotification((n: RealtimeNotification) => {
      // A test fee is for the desk only.
      if (n.payload?.entity === 'tests' && user?.role !== 'receptionist') return;
      setNotificationCount((c) => c + 1);
      setNotifications((prev) => [n, ...prev].slice(0, 50));
    });
    return () => { unsubscribe(); };
  }, [user?.role]);

  return (
    <AppBar
      position="static"
      color="inherit"
      elevation={0}
      sx={{
        zIndex: 1,
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: alpha(theme.palette.background.paper, 0.72),
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        borderRadius: 3,
        boxShadow: '0 1px 8px rgba(0,0,0,0.06)',
      }}
    >
      <Toolbar sx={{ minHeight: { xs: 48, md: 52 }, gap: 2, pl: { xs: 3, md: 'calc(var(--mui-spacing) / 2)' }, pr: { xs: 3, md: 1 } }} >
        {/* Mobile menu */}
        < IconButton
          aria-label="Open navigation"
          edge="start"
          onClick={onMenuClick}
          sx={{ display: { md: 'none' }, mr: 0 }}
        >
          <MenuIcon />
        </IconButton>

        {/* Scrollable nav tabs */}
        <Box
          onWheel={(e) => {
            const scroller = e.currentTarget.querySelector('.MuiTabs-scroller');
            if (scroller) {
              scroller.scrollLeft += e.deltaY;
            }
          }}
          sx={{ display: { xs: 'none', md: 'flex' }, flex: 1, minWidth: 0, overflow: 'hidden' }}
        >
          <Tabs
            value={activeIndex < 0 ? false : activeIndex}
            onChange={(_, i) => navigate(navItems[i].path)}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{
              width: '100%',
              bgcolor: alpha(theme.palette.text.primary, 0.05),
              borderRadius: 99,
              p: '4px',
              minHeight: 0,
              '& .MuiTabs-indicator': {
                height: '100%',
                borderRadius: 99,
                bgcolor: 'background.paper',
                boxShadow: theme.shadows[2],
                zIndex: 0,
              },
              '& .MuiTabs-flexContainer': {
                flexWrap: 'nowrap',
                justifyContent: navItems.length > 7 ? 'flex-start' : 'center',
              },
              '& .MuiTabs-scroller': {
                overflowX: 'auto !important',
                scrollbarWidth: 'none',
                '&::-webkit-scrollbar': { display: 'none' },
              },
              '& .MuiTabs-scrollButtons': {
                borderRadius: 99,
                width: 28,
                height: 28,
                alignSelf: 'center',
                '&.Mui-disabled': { opacity: 0.25 },
              },
            }}
          >
            {navItems.map((item) => (
              <Tab
                key={item.path}
                label={item.label}
                disableRipple
                sx={{
                  position: 'relative',
                  zIndex: 1,
                  minHeight: 0,
                  minWidth: 'max-content',
                  flexShrink: 0,
                  px: 2.2,
                  py: 0.85,
                  borderRadius: 99,
                  fontSize: 14,
                  fontWeight: 500,
                  textTransform: 'none',
                  whiteSpace: 'nowrap',
                  color: 'text.secondary',
                  '&.Mui-selected': { fontWeight: 700, color: 'text.primary' },
                }}
              />
            ))}
          </Tabs>
        </Box>

        {/* Right actions */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, ml: 'auto' }}>
          <Box
            onClick={openSearch}
            sx={{
              display: { xs: 'none', lg: 'flex' },
              alignItems: 'center',
              gap: 1,
              width: 200,
              px: 1.5,
              py: 1.2,
              borderRadius: 99,
              bgcolor: alpha(theme.palette.text.primary, 0.05),
              cursor: 'pointer',
              '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.09) },
              transition: 'background 0.15s',
            }}
          >
            <SearchOutlinedIcon fontSize="small" sx={{ color: 'text.secondary' }} />
            <Typography variant="body2" color="text.disabled" sx={{ flex: 1, fontSize: 13 }}>Search…</Typography>
            <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10, bgcolor: alpha(theme.palette.text.primary, 0.08), px: 0.7, py: 0.2, borderRadius: 1 }}>Ctrl K</Typography>
          </Box>
          <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
          <SyncBadge />
          <Tooltip title={isDarkMode ? 'Light mode' : 'Dark mode'}>
            <IconButton onClick={toggleColorMode} size="small">
              {isDarkMode ? <LightModeOutlinedIcon fontSize="small" /> : <DarkModeOutlinedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
          <IconButton size="small" onClick={(e) => setBellAnchor(e.currentTarget)}>
            <Badge badgeContent={notificationCount} color="error" max={99}>
              <NotificationsNoneOutlinedIcon fontSize="small" />
            </Badge>
          </IconButton>

          <Popover
            open={Boolean(bellAnchor)}
            anchorEl={bellAnchor}
            onClose={() => setBellAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { sx: { width: 320, borderRadius: 1, mt: 1, boxShadow: '0 4px 20px rgba(0,0,0,0.12)' } } }}
          >
            <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="subtitle2" fontWeight={700}>Notifications</Typography>
              {notifications.length > 0 && (
                <Button
                  size="small"
                  startIcon={<DoneAllIcon fontSize="small" />}
                  onClick={() => { setNotifications([]); setNotificationCount(0); }}
                  sx={{ fontSize: '0.72rem' }}
                >
                  Clear all
                </Button>
              )}
            </Box>
            <Divider />
            {notifications.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography variant="body2" color="text.disabled">No notifications.</Typography>
              </Box>
            ) : (
              <List dense disablePadding sx={{
                maxHeight: 360, overflowY: 'auto',
                '&::-webkit-scrollbar': { width: 4 },
                '&::-webkit-scrollbar-thumb': { bgcolor: 'divider', borderRadius: 1 },
              }}>
                {notifications.map((n) => (
                  <ListItem key={n.id} divider alignItems="flex-start"
                    sx={{ gap: 1, '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <Box sx={{
                      width: 8, height: 8, borderRadius: '50%', mt: 0.8, flexShrink: 0,
                      bgcolor: n.kind === 'success' ? 'success.main' : n.kind === 'warning' ? 'warning.main' : n.kind === 'error' ? 'error.main' : 'primary.main',
                    }} />
                    <ListItemText
                      primary={n.title}
                      secondary={n.message}
                      slotProps={{
                        primary: { style: { fontWeight: 600, fontSize: '0.82rem' } },
                        secondary: { style: { fontSize: '0.75rem' } },
                      }}
                    />
                    <Typography variant="caption" color="text.disabled" sx={{ flexShrink: 0, mt: 0.5 }}>
                      {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </Typography>
                  </ListItem>
                ))}
              </List>
            )}
          </Popover>
          <Chip
            label={user?.role ?? ''}
            size="small"
            sx={{
              display: { xs: 'none', sm: 'flex' },
              textTransform: 'capitalize',
              bgcolor: alpha(theme.palette.primary.main, 0.1),
              color: 'primary.main',
              fontWeight: 700,
              fontSize: 11,
              height: 22,
              borderRadius: 1,
            }}
          />
          <Tooltip title={user?.name ?? ''}>
            <Box
              component="span"
              onClick={(e) => setAvatarAnchor(e.currentTarget)}
              sx={{
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: '50%',
                transition: 'transform 0.15s ease',
                '&:hover': { transform: 'scale(1.05)' },
              }}
            >
              <DoctorAvatar
                src={user?.avatar}
                name={user?.name}
                size={34}
                fallback={avatarFallbackFromRole(user?.role)}
              />
            </Box>
          </Tooltip>

          <Menu anchorEl={avatarAnchor} open={Boolean(avatarAnchor)} onClose={() => setAvatarAnchor(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            slotProps={{ paper: { sx: { mt: 1, minWidth: 210, borderRadius: 1.5, p: 0.5, boxShadow: '0 8px 30px rgba(0,0,0,0.15)' } } }}
          >
            <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <DoctorAvatar
                src={user?.avatar}
                name={user?.name}
                size={40}
                fallback={avatarFallbackFromRole(user?.role)}
              />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle2" fontWeight={700} noWrap>{user?.name}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>{user?.role}</Typography>
              </Box>
            </Box>
            <Divider sx={{ my: 0.5 }} />
            <MenuItem
              onClick={() => {
                setAvatarAnchor(null);
                avatarInputRef.current?.click();
              }}
              sx={{ fontSize: 13.5, borderRadius: 1 }}
            >
              <PhotoCameraOutlinedIcon fontSize="small" sx={{ mr: 1.25, color: 'text.secondary' }} /> Change Photo
            </MenuItem>
            <MenuItem onClick={() => { setAvatarAnchor(null); setPwDialogOpen(true); }} sx={{ fontSize: 13.5, borderRadius: 1 }}>
              <LockOutlinedIcon fontSize="small" sx={{ mr: 1.25, color: 'text.secondary' }} /> Change Password
            </MenuItem>
            <Divider sx={{ my: 0.5 }} />
            <MenuItem onClick={() => { setAvatarAnchor(null); handleLogout(); }} sx={{ color: 'error.main', fontSize: 13.5, borderRadius: 1 }}>
              <LogoutOutlinedIcon fontSize="small" sx={{ mr: 1.25 }} /> Logout
            </MenuItem>
          </Menu>

          <Dialog open={pwDialogOpen} onClose={() => setPwDialogOpen(false)} maxWidth="xs" fullWidth PaperProps={dialogPaperProps}>
            <FormDialogTitle title="Change Password" subtitle="Enter your current and new password." />
            <DialogContent sx={dialogContentSx}>
              <Stack spacing={2} sx={{ mt: 1 }}>
                {pwError && <Alert severity="error">{pwError}</Alert>}
                <TextField label="Current Password" type="password" fullWidth value={pwCurrent} onChange={(e) => setPwCurrent(e.target.value)} />
                <TextField label="New Password" type="password" fullWidth value={pwNew} onChange={(e) => setPwNew(e.target.value)} />
                <TextField label="Confirm New Password" type="password" fullWidth value={pwConfirm} onChange={(e) => setPwConfirm(e.target.value)} />
              </Stack>
            </DialogContent>
            <DialogActions sx={dialogActionsSx}>
              <Button onClick={() => setPwDialogOpen(false)} disabled={pwLoading} sx={dialogCancelBtnSx}>Cancel</Button>
              <SubmitButton loading={pwLoading} onClick={() => void handleChangePassword()}>Save</SubmitButton>
            </DialogActions>
          </Dialog>
          <Tooltip title="Logout">
            <IconButton size="small" onClick={handleLogout} sx={{ display: { xs: 'flex', sm: 'none' } }}>
              <LogoutOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              void fileToAvatarDataUrl(file)
                .then(async (dataUrl) => {
                  await updateAvatar(dataUrl);
                  showAppToast({ message: 'Profile photo updated', type: 'success' });
                })
                .catch((err: unknown) => {
                  showAppToast({ message: err instanceof Error ? err.message : 'Unable to use that image', type: 'error' });
                });
            }}
          />
        </Box>
      </Toolbar>
    </AppBar >
  );
}
