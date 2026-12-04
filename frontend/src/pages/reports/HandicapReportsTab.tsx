import React, { useState, useMemo } from 'react';
import {
  Box,
  Typography,
  Paper,
  Button,
  Stack,
  Chip,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  CircularProgress,
  Alert,
  useMediaQuery,
  useTheme,
  Card,
  CardContent,
  alpha,
  Grid,
  Collapse,
  IconButton,
  Divider,
  Grow,
  SwipeableDrawer,
  Fab,
  Zoom,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
} from '@mui/material';
import {
  PictureAsPdf as PdfIcon,
  TableChart as ExcelIcon,
  Accessible as HandicapIcon,
  FilterList as FilterIcon,
  CheckCircle as ResolvedIcon,
  Error as ActiveIcon,
  Download as DownloadIcon,
  Close as CloseIcon,
  Refresh as RefreshIcon,
  AddBox as PlacementIcon,
  RemoveCircle as RevokeIcon,
  FormatPaint as MarkingIcon,
} from '@mui/icons-material';
import DatePickerField from '../../components/common/DatePickerField';
import ChartCard from '../../components/charts/ChartCard';
import { useGetHandicapRequestsQuery } from '../../store/api/handicap.api';
import { HANDICAP_REQUEST_TYPE_LABELS, HANDICAP_REQUEST_STATUS_LABELS } from '../../types/handicap.types';
import type { HandicapRequestType, HandicapRequestStatus } from '../../types/handicap.types';
import { loadPDFLibs, loadXLSXLib } from '../../utils/lazyExportLibs';
import { drawStatCards, drawStatusDistributionBar, type RGB } from '../../utils/pdfCharts';
import { format } from 'date-fns';
import { ro } from 'date-fns/locale';

interface HandicapReportsTabProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string | null) => void;
  onEndDateChange: (date: string | null) => void;
}

const REQUEST_TYPE_COLORS: Record<HandicapRequestType, string> = {
  AMPLASARE_PANOU: '#2563eb',
  REVOCARE_PANOU: '#d97706',
  CREARE_MARCAJ: '#64748b',
};

const REQUEST_TYPE_ICONS: Record<HandicapRequestType, React.ReactNode> = {
  AMPLASARE_PANOU: <PlacementIcon />,
  REVOCARE_PANOU: <RevokeIcon />,
  CREARE_MARCAJ: <MarkingIcon />,
};

/** Card de statistica (definit in afara componentei ca sa nu se recreeze la fiecare randare). */
const StatCard: React.FC<{
  title: string;
  value: number;
  icon: React.ReactNode;
  color: string;
}> = ({ title, value, icon, color }) => (
  <Card
    sx={{
      borderRadius: 2,
      bgcolor: alpha(color, 0.08),
      border: `1px solid ${alpha(color, 0.2)}`,
    }}
  >
    <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
      <Stack direction="row" alignItems="center" spacing={1.5}>
        <Box
          sx={{
            p: 1,
            borderRadius: 1.5,
            bgcolor: alpha(color, 0.15),
            color: color,
            display: 'flex',
          }}
        >
          {icon}
        </Box>
        <Box>
          <Typography variant="h5" fontWeight={700} color={color}>
            {value}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {title}
          </Typography>
        </Box>
      </Stack>
    </CardContent>
  </Card>
);

const HandicapReportsTab: React.FC<HandicapReportsTabProps> = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
}) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const [selectedType, setSelectedType] = useState<HandicapRequestType | 'ALL'>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<HandicapRequestStatus | 'ALL'>('ALL');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exportDrawerOpen, setExportDrawerOpen] = useState(false);

  // Fetch data
  const { data: allRequests = [], isLoading, refetch } = useGetHandicapRequestsQuery(
    selectedStatus !== 'ALL' ? { status: selectedStatus } : undefined
  );

  // Filter data by date range and type
  const filteredRequests = useMemo(() => {
    return allRequests.filter(request => {
      const requestDate = new Date(request.createdAt);
      const start = startDate ? new Date(startDate) : null;
      const end = endDate ? new Date(endDate) : null;

      if (start && requestDate < start) return false;
      if (end) {
        const endOfDay = new Date(end);
        endOfDay.setHours(23, 59, 59, 999);
        if (requestDate > endOfDay) return false;
      }
      if (selectedType !== 'ALL' && request.requestType !== selectedType) return false;

      return true;
    });
  }, [allRequests, startDate, endDate, selectedType]);

  // Statistics
  const stats = useMemo(() => {
    const byType: Record<HandicapRequestType, { active: number; resolved: number }> = {
      AMPLASARE_PANOU: { active: 0, resolved: 0 },
      REVOCARE_PANOU: { active: 0, resolved: 0 },
      CREARE_MARCAJ: { active: 0, resolved: 0 },
    };

    filteredRequests.forEach(r => {
      // Un tip necunoscut (ex: adaugat ulterior) nu trebuie sa blocheze raportul
      const t = byType[r.requestType];
      if (!t) return;
      if (r.status === 'ACTIVE') {
        t.active++;
      } else {
        t.resolved++;
      }
    });

    const total = filteredRequests.length;
    const active = filteredRequests.filter(r => r.status === 'ACTIVE').length;
    const resolved = filteredRequests.filter(r => r.status === 'FINALIZAT').length;

    return { total, active, resolved, byType };
  }, [filteredRequests]);

  // Export to PDF
  const exportToPDF = async () => {
    const { jsPDF, autoTable } = await loadPDFLibs();
    const doc = new jsPDF();
    const pageWidth = 210;
    const INDIGO: RGB = [99, 102, 241];
    const ORANGE: RGB = [255, 152, 0];
    const GREEN: RGB = [76, 175, 80];

    // Header band
    doc.setFillColor(INDIGO[0], INDIGO[1], INDIGO[2]);
    doc.roundedRect(14, 10, pageWidth - 28, 14, 3, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(255, 255, 255);
    doc.text('Raport Solicitari Parcari Handicap', pageWidth / 2, 19, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(80, 80, 80);
    const periodText = startDate && endDate
      ? `Perioada: ${format(new Date(startDate), 'dd.MM.yyyy')} - ${format(new Date(endDate), 'dd.MM.yyyy')}`
      : 'Toate inregistrarile';
    doc.text(`${periodText}  |  Generat la: ${format(new Date(), 'dd.MM.yyyy HH:mm')}`, pageWidth / 2, 30, { align: 'center' });

    let yPos = 36;

    // Stat cards
    yPos = drawStatCards(doc, [
      { label: 'Total Solicitari', value: stats.total, color: INDIGO },
      { label: 'Active', value: stats.active, color: ORANGE },
      { label: 'Finalizate', value: stats.resolved, color: GREEN },
    ], 14, yPos, pageWidth);

    // Distribution bar
    yPos = drawStatusDistributionBar(doc, [
      { label: 'Active', value: stats.active, color: ORANGE },
      { label: 'Finalizate', value: stats.resolved, color: GREEN },
    ], 14, yPos, pageWidth - 28, { title: 'Status solicitari' });

    // Table
    const tableData = filteredRequests.map(r => [
      HANDICAP_REQUEST_TYPE_LABELS[r.requestType],
      r.location,
      r.personName || '-',
      r.carPlate || '-',
      HANDICAP_REQUEST_STATUS_LABELS[r.status],
      format(new Date(r.createdAt), 'dd.MM.yyyy'),
      r.resolver?.fullName || '-',
    ]);

    autoTable(doc, {
      startY: yPos + 2,
      margin: { left: 14, right: 14, top: 20, bottom: 20 },
      tableWidth: pageWidth - 28,
      head: [['Tip', 'Locatie', 'Persoana', 'Nr. Auto', 'Status', 'Data', 'Rezolvat de']],
      body: tableData,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [99, 102, 241], textColor: 255, fontStyle: 'bold' },
    });

    doc.save(`raport-parcari-handicap-${format(new Date(), 'yyyy-MM-dd')}.pdf`);
    setExportDrawerOpen(false);
  };

  // Export to Excel
  const exportToExcel = async () => {
    const XLSX = await loadXLSXLib();
    const excelData = filteredRequests.map(r => ({
      'Tip Solicitare': HANDICAP_REQUEST_TYPE_LABELS[r.requestType],
      'Locatie': r.location,
      'Link Google Maps': r.googleMapsLink || '',
      'Persoana': r.personName || '',
      'Nr. Certificat': r.handicapCertificateNumber || '',
      'Nr. Auto': r.carPlate || '',
      'Nr. Legitimatie Auto': r.autoNumber || '',
      'Telefon': r.phone || '',
      'Descriere': r.description,
      'Status': HANDICAP_REQUEST_STATUS_LABELS[r.status],
      'Data Creare': format(new Date(r.createdAt), 'dd.MM.yyyy HH:mm'),
      'Creat de': r.creator?.fullName || '',
      'Rezolvat de': r.resolver?.fullName || '',
      'Data Rezolvare': r.resolvedAt ? format(new Date(r.resolvedAt), 'dd.MM.yyyy HH:mm') : '',
      'Descriere Rezolutie': r.resolutionDescription || '',
    }));

    const ws = XLSX.utils.json_to_sheet(excelData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Solicitari Handicap');

    // Auto-width columns
    const maxWidth = 50;
    const colWidths = Object.keys(excelData[0] || {}).map(key => ({
      wch: Math.min(maxWidth, Math.max(key.length, ...excelData.map(row => String(row[key as keyof typeof row] || '').length)))
    }));
    ws['!cols'] = colWidths;

    XLSX.writeFile(wb, `raport-parcari-handicap-${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
    setExportDrawerOpen(false);
  };

  // Stat Card Component

  // Filters Panel
  const FiltersPanel = (
    <Stack spacing={2} sx={{ p: 2 }}>
      <Typography variant="subtitle1" fontWeight={600}>
        Filtre Raport
      </Typography>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <DatePickerField
          label="De la"
          value={startDate}
          onChange={onStartDateChange}
          maxDate={endDate || undefined}
        />
        <DatePickerField
          label="Pana la"
          value={endDate}
          onChange={onEndDateChange}
          minDate={startDate || undefined}
        />
      </Stack>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <FormControl fullWidth size="small">
          <InputLabel>Tip solicitare</InputLabel>
          <Select
            value={selectedType}
            label="Tip solicitare"
            onChange={(e) => setSelectedType(e.target.value as HandicapRequestType | 'ALL')}
          >
            <MenuItem value="ALL">Toate tipurile</MenuItem>
            <MenuItem value="AMPLASARE_PANOU">Amplasare panouri</MenuItem>
            <MenuItem value="REVOCARE_PANOU">Revocare panouri</MenuItem>
            <MenuItem value="CREARE_MARCAJ">Creare marcaje</MenuItem>
          </Select>
        </FormControl>

        <FormControl fullWidth size="small">
          <InputLabel>Status</InputLabel>
          <Select
            value={selectedStatus}
            label="Status"
            onChange={(e) => setSelectedStatus(e.target.value as HandicapRequestStatus | 'ALL')}
          >
            <MenuItem value="ALL">Toate statusurile</MenuItem>
            <MenuItem value="ACTIVE">Active</MenuItem>
            <MenuItem value="FINALIZAT">Finalizate</MenuItem>
          </Select>
        </FormControl>
      </Stack>

      <Button
        variant="outlined"
        startIcon={<RefreshIcon />}
        onClick={() => refetch()}
        fullWidth
      >
        Actualizeaza date
      </Button>
    </Stack>
  );

  // Export Drawer Content
  const ExportDrawerContent = (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Typography variant="h6">Exporta Raport</Typography>
        <IconButton onClick={() => setExportDrawerOpen(false)}>
          <CloseIcon />
        </IconButton>
      </Box>

      <Stack spacing={2}>
        <Button
          fullWidth
          variant="contained"
          size="large"
          startIcon={<PdfIcon />}
          onClick={exportToPDF}
          disabled={filteredRequests.length === 0}
          sx={{
            bgcolor: '#dc2626',
            '&:hover': { bgcolor: '#dc2626' },
            py: 1.5,
          }}
        >
          Exporta PDF
        </Button>

        <Button
          fullWidth
          variant="contained"
          size="large"
          startIcon={<ExcelIcon />}
          onClick={exportToExcel}
          disabled={filteredRequests.length === 0}
          sx={{
            bgcolor: '#059669',
            '&:hover': { bgcolor: '#059669' },
            py: 1.5,
          }}
        >
          Exporta Excel
        </Button>
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, textAlign: 'center' }}>
        {filteredRequests.length} inregistrari vor fi exportate
      </Typography>
    </Box>
  );

  return (
    <Box>
      {/* Header with gradient */}
      <Grow in={true} timeout={500}>
        <Paper
          sx={{
            p: { xs: 2, sm: 3 },
            mb: 3,
            background: `linear-gradient(135deg, #475569 0%, #64748b 100%)`,
            color: 'white',
            borderRadius: 3,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              position: 'absolute',
              top: -50,
              right: -50,
              width: 150,
              height: 150,
              borderRadius: '50%',
              background: 'rgba(255, 255, 255, 0.1)',
            }}
          />
          <Stack direction="row" alignItems="center" spacing={2}>
            <HandicapIcon sx={{ fontSize: 32 }} />
            <Box>
              <Typography variant="h5" fontWeight={700}>
                Rapoarte Parcari Handicap
              </Typography>
              <Typography variant="body2" sx={{ opacity: 0.9 }}>
                Solicitari de amplasare/revocare panouri si creare marcaje
              </Typography>
            </Box>
          </Stack>
        </Paper>
      </Grow>

      {/* Chart */}
      <Box sx={{ mb: 2 }}>
        <ChartCard
          title="Solicitari handicap pe tip si status"
          subtitle="Comuta intre Coloane / Linie / Cerc / Sfera / Polar / Radar"
          labels={['Amplasare panou', 'Revocare panou', 'Creare marcaj']}
          series={[
            {
              label: 'Active',
              data: [
                stats.byType.AMPLASARE_PANOU.active,
                stats.byType.REVOCARE_PANOU.active,
                stats.byType.CREARE_MARCAJ.active,
              ],
              color: '#d97706',
            },
            {
              label: 'Finalizate',
              data: [
                stats.byType.AMPLASARE_PANOU.resolved,
                stats.byType.REVOCARE_PANOU.resolved,
                stats.byType.CREARE_MARCAJ.resolved,
              ],
              color: '#059669',
            },
          ]}
          defaultType="bar"
        />
      </Box>

      {/* Stats Cards */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 6, sm: 6, md: 3 }}>
          <StatCard
            title="Total"
            value={stats.total}
            icon={<HandicapIcon />}
            color="#475569"
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 3 }}>
          <StatCard
            title="Active"
            value={stats.active}
            icon={<ActiveIcon />}
            color="#dc2626"
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 3 }}>
          <StatCard
            title="Finalizate"
            value={stats.resolved}
            icon={<ResolvedIcon />}
            color="#059669"
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 3 }}>
          <StatCard
            title="Amplasari"
            value={stats.byType.AMPLASARE_PANOU.active + stats.byType.AMPLASARE_PANOU.resolved}
            icon={<PlacementIcon />}
            color="#2563eb"
          />
        </Grid>
      </Grid>

      {/* Filters */}
      <Paper sx={{ mb: 3, borderRadius: 2 }}>
        <Box
          sx={{
            p: 2,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
          }}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <Stack direction="row" alignItems="center" spacing={1}>
            <FilterIcon color="primary" />
            <Typography fontWeight={500}>Filtre</Typography>
            {(selectedType !== 'ALL' || selectedStatus !== 'ALL' || startDate || endDate) && (
              <Chip label="Active" size="small" color="primary" />
            )}
          </Stack>
          <IconButton size="small">
            {filtersOpen ? <CloseIcon /> : <FilterIcon />}
          </IconButton>
        </Box>
        <Collapse in={filtersOpen}>
          <Divider />
          {FiltersPanel}
        </Collapse>
      </Paper>

      {/* Data Table */}
      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      ) : filteredRequests.length === 0 ? (
        <Alert severity="info" sx={{ borderRadius: 2 }}>
          Nu exista solicitari pentru filtrele selectate.
        </Alert>
      ) : (
        <TableContainer component={Paper} sx={{ borderRadius: 2, overflowX: 'auto' }}>
          <Table size={isMobile ? 'small' : 'medium'} stickyHeader>
            <TableHead>
              <TableRow sx={{ bgcolor: alpha('#475569', 0.08) }}>
                <TableCell sx={{ fontWeight: 600 }}>Tip</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Locatie</TableCell>
                {!isMobile && <TableCell sx={{ fontWeight: 600 }}>Persoana</TableCell>}
                {!isMobile && <TableCell sx={{ fontWeight: 600 }}>Nr. Auto</TableCell>}
                <TableCell sx={{ fontWeight: 600 }}>Status</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Data</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredRequests.slice(0, 50).map((request) => (
                <TableRow key={request.id} hover>
                  <TableCell>
                    <Chip
                      icon={REQUEST_TYPE_ICONS[request.requestType] as React.ReactElement}
                      label={isMobile ? HANDICAP_REQUEST_TYPE_LABELS[request.requestType].split(' ')[0] : HANDICAP_REQUEST_TYPE_LABELS[request.requestType]}
                      size="small"
                      sx={{
                        bgcolor: alpha(REQUEST_TYPE_COLORS[request.requestType], 0.1),
                        color: REQUEST_TYPE_COLORS[request.requestType],
                        '& .MuiChip-icon': { color: REQUEST_TYPE_COLORS[request.requestType] },
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" noWrap sx={{ maxWidth: { xs: 100, sm: 200 } }}>
                      {request.location}
                    </Typography>
                  </TableCell>
                  {!isMobile && <TableCell>{request.personName || '-'}</TableCell>}
                  {!isMobile && <TableCell>{request.carPlate || '-'}</TableCell>}
                  <TableCell>
                    <Chip
                      label={HANDICAP_REQUEST_STATUS_LABELS[request.status]}
                      size="small"
                      sx={{
                        bgcolor: request.status === 'ACTIVE' ? '#dc262620' : '#05966920',
                        color: request.status === 'ACTIVE' ? '#dc2626' : '#059669',
                        fontWeight: 600,
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {format(new Date(request.createdAt), isMobile ? 'dd.MM' : 'dd MMM yyyy', { locale: ro })}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {filteredRequests.length > 50 && (
            <Box sx={{ p: 2, textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                Afisate primele 50 din {filteredRequests.length} inregistrari. Exporta pentru lista completa.
              </Typography>
            </Box>
          )}
        </TableContainer>
      )}

      {/* Export FAB (Mobile) */}
      {isMobile && (
        <Zoom in={filteredRequests.length > 0}>
          <Fab
            color="primary"
            sx={{
              position: 'fixed',
              bottom: 'calc(80px + env(safe-area-inset-bottom, 0px))',
              right: 16,
              background: 'linear-gradient(135deg, #475569 0%, #64748b 100%)',
            }}
            onClick={() => setExportDrawerOpen(true)}
          >
            <DownloadIcon />
          </Fab>
        </Zoom>
      )}

      {/* Export Buttons (Desktop) */}
      {!isMobile && filteredRequests.length > 0 && (
        <Stack direction="row" spacing={2} justifyContent="flex-end" sx={{ mt: 3 }}>
          <Button
            variant="contained"
            startIcon={<PdfIcon />}
            onClick={exportToPDF}
            sx={{ bgcolor: '#dc2626', '&:hover': { bgcolor: '#dc2626' } }}
          >
            Exporta PDF
          </Button>
          <Button
            variant="contained"
            startIcon={<ExcelIcon />}
            onClick={exportToExcel}
            sx={{ bgcolor: '#059669', '&:hover': { bgcolor: '#059669' } }}
          >
            Exporta Excel
          </Button>
        </Stack>
      )}

      {/* Export Drawer (Mobile) */}
      <SwipeableDrawer
        anchor="bottom"
        open={exportDrawerOpen}
        onClose={() => setExportDrawerOpen(false)}
        onOpen={() => setExportDrawerOpen(true)}
        PaperProps={{
          sx: { borderRadius: '16px 16px 0 0' },
        }}
      >
        {ExportDrawerContent}
      </SwipeableDrawer>
    </Box>
  );
};

export default React.memo(HandicapReportsTab);
