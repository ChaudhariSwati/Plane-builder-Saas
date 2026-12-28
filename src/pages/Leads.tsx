import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { PhoneField, SearchableSelect } from '../components/LeadContactFields';
import { PaginationBar } from '../components/PaginationBar';
import { showDate, todayISO, uid } from '../lib/format';
import { paginateRows } from '../lib/pagination';
import {
  digitsOnly,
  formatLeadValidationErrors,
  parseLegacyPhone,
  validateLeadContact,
  validateLeadContactSync,
  type LeadContactField,
  type LeadFieldErrors,
} from '../lib/leadValidation';
import {
  focusFirstError,
  normalizeEmail,
  normalizeIndianMobile,
  validateDate,
} from '../lib/validation';
import {
  DEFAULT_COUNTRY,
  DEFAULT_INDIA_STATE,
  getCitiesForLocation,
  getCountryOptions,
  getDistrictsForState,
  getIndiaCities,
  getIndiaDistricts,
  getIndiaStates,
  getStatesForCountry,
  inferIndiaDistrict,
  normalizeLocationToken,
} from '../lib/locations';
import { followUpUrgency, markFollowUpDone, rescheduleFollowUp } from '../lib/operations';
import type { FollowUpOutcome, Lead, LeadStatus, SiteVisit } from '../types';

const STATUS_BADGE: Record<LeadStatus, string> = {
  New: 'blue',
  Contacted: 'gray',
  'Follow-Up Scheduled': 'amber',
  'Site Visit Scheduled': 'amber',
  Quoted: 'blue',
  Won: 'green',
  Lost: 'red',
};

const emptyLeadForm = () => ({
  customerName: '',
  country: DEFAULT_COUNTRY,
  mobileCountry: DEFAULT_COUNTRY,
  mobile: '',
  alternateCountry: DEFAULT_COUNTRY,
  alternateMobile: '',
  email: '',
  address: '',
  city: '',
  district: '',
  state: DEFAULT_INDIA_STATE,
  pincode: '',
  source: 'Direct Call',
  requirementNotes: '',
  assignedEmployeeId: '',
  nextFollowUpDate: todayISO(),
  status: 'New' as LeadStatus,
});

function resolveEditableIndiaState(rawState: string): string {
  const trimmed = (rawState || '').trim();
  if (!trimmed) return '';
  const token = normalizeLocationToken(trimmed);
  if (token === 'dadra and nagar haveli and daman and diu') {
    return 'The Dadra and Nagar Haveli and Daman and Diu';
  }
  const match = getIndiaStates().find((s) => normalizeLocationToken(s) === token);
  return match ?? trimmed;
}

export default function Leads() {
  const { leads, employees, quotes, upsertLead, removeLead, toast } = useApp();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const today = todayISO();

  const [view, setView] = useState<'list' | 'new'>('list');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>(() => params.get('id') ?? '');
  const [form, setForm] = useState(emptyLeadForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [touched, setTouched] = useState<Partial<Record<LeadContactField | 'nextFollowUpDate', boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [asyncErrors, setAsyncErrors] = useState<LeadFieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const [stateOptions, setStateOptions] = useState<readonly string[]>(() => getIndiaStates());
  const [districtOptions, setDistrictOptions] = useState<readonly string[]>(() =>
    getIndiaDistricts(DEFAULT_INDIA_STATE),
  );
  const [cityOptions, setCityOptions] = useState<readonly string[]>([]);
  const [loadingStates, setLoadingStates] = useState(false);
  const [loadingCities, setLoadingCities] = useState(false);

  // Follow-up action state
  const [reschedDate, setReschedDate] = useState(today);
  const [reschedNote, setReschedNote] = useState('');
  const [doneOutcome, setDoneOutcome] = useState<FollowUpOutcome>('Interested');
  const [doneNextDate, setDoneNextDate] = useState('');
  const [doneNote, setDoneNote] = useState('');

  const formRef = useRef<HTMLFormElement>(null);
  const [reschedErr, setReschedErr] = useState<string | undefined>();
  const [doneNextErr, setDoneNextErr] = useState<string | undefined>();
  const [svErr, setSvErr] = useState<string | undefined>();
  const [svDate, setSvDate] = useState(today);
  const [svTime, setSvTime] = useState('11:00');
  const [svEngineerId, setSvEngineerId] = useState('');
  const [svSpec, setSvSpec] = useState('');
  const [svLoad, setSvLoad] = useState('');
  const [svNotes, setSvNotes] = useState('');

  useEffect(() => {
    if (params.get('new') === '1') {
      setEditingId(null);
      setForm(emptyLeadForm());
      setTouched({});
      setSubmitted(false);
      setAsyncErrors({});
      setView('new');
      return;
    }
    const qId = params.get('id');
    if (qId) {
      setSelectedId(qId);
      setView('list');
    }
  }, [params]);

  const empName = (id?: string) => employees.find((e) => e.id === id)?.name || 'Unassigned';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
      const createdDate = l.createdAt.slice(0, 10);
      if (fromDate && createdDate < fromDate) return false;
      if (toDate && createdDate > toDate) return false;
      if (!q) return true;
      return [l.customerName, l.mobile, l.alternateMobile, l.city, l.email, empName(l.assignedEmployeeId)]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, search, statusFilter, fromDate, toDate, employees]);

  const paged = useMemo(() => paginateRows(filtered, page, 25), [filtered, page]);

  const selected = useMemo(
    () => leads.find((l) => l.id === selectedId) ?? filtered[0] ?? null,
    [leads, filtered, selectedId],
  );

  useEffect(() => {
    let active = true;
    const country = (form.country || DEFAULT_COUNTRY).toUpperCase();
    if (country === DEFAULT_COUNTRY) {
      setStateOptions(getIndiaStates());
      setLoadingStates(false);
      return;
    }
    setLoadingStates(true);
    getStatesForCountry(country)
      .then((list) => {
        if (active) setStateOptions(list);
      })
      .finally(() => {
        if (active) setLoadingStates(false);
      });
    return () => {
      active = false;
    };
  }, [form.country]);

  useEffect(() => {
    let active = true;
    const country = (form.country || DEFAULT_COUNTRY).toUpperCase();
    if (country === DEFAULT_COUNTRY) {
      setDistrictOptions(form.state ? getIndiaDistricts(form.state) : []);
      return;
    }
    getDistrictsForState(country, form.state).then((list) => {
      if (active) setDistrictOptions(list);
    });
    return () => {
      active = false;
    };
  }, [form.country, form.state]);

  useEffect(() => {
    let active = true;
    const country = (form.country || DEFAULT_COUNTRY).toUpperCase();
    if (country === DEFAULT_COUNTRY) {
      setCityOptions(form.state && form.district ? getIndiaCities(form.state, form.district) : []);
      setLoadingCities(false);
      return;
    }
    if (!form.state && stateOptions.length > 0) {
      setCityOptions([]);
      setLoadingCities(false);
      return;
    }
    setLoadingCities(true);
    getCitiesForLocation(country, form.state, form.district)
      .then((list) => {
        if (active) setCityOptions(list);
      })
      .finally(() => {
        if (active) setLoadingCities(false);
      });
    return () => {
      active = false;
    };
  }, [form.country, form.state, form.district, stateOptions.length]);

  const syncErrors = useMemo(() => validateLeadContactSync(form), [form]);
  const countrySelectOptions = useMemo(
    () =>
      getCountryOptions().map((c) => ({
        value: c.iso2,
        label: c.name,
        hint: c.iso2,
        flagIso2: c.iso2,
      })),
    [],
  );

  const touch = (field: LeadContactField) => setTouched((prev) => ({ ...prev, [field]: true }));
  const fieldErr = (field: LeadContactField): string | undefined =>
    submitted || touched[field] ? (asyncErrors[field] ?? syncErrors[field]) : undefined;

  function openNew() {
    setEditingId(null);
    setForm(emptyLeadForm());
    setTouched({});
    setSubmitted(false);
    setAsyncErrors({});
    setView('new');
  }

  function openEdit(lead: Lead) {
    setEditingId(lead.id);
    const country = (lead.country || DEFAULT_COUNTRY).toUpperCase();
    const parsedMobile = parseLegacyPhone(lead.mobile, lead.mobileCountry ?? country);
    const parsedAlt = parseLegacyPhone(
      lead.alternateMobile,
      lead.alternateCountry ?? parsedMobile.country,
    );
    const resolvedState =
      country === DEFAULT_COUNTRY ? resolveEditableIndiaState(lead.state) : lead.state;
    const resolvedDistrict =
      lead.district ||
      (country === DEFAULT_COUNTRY ? inferIndiaDistrict(resolvedState, lead.city, lead.pincode) : '');

    setForm({
      customerName: lead.customerName,
      country,
      mobileCountry: parsedMobile.country,
      mobile: parsedMobile.digits,
      alternateCountry: parsedAlt.country,
      alternateMobile: parsedAlt.digits,
      email: lead.email,
      address: lead.address,
      city: lead.city,
      district: resolvedDistrict,
      state: resolvedState,
      pincode: lead.pincode,
      source: lead.source,
      requirementNotes: lead.requirementNotes,
      assignedEmployeeId: lead.assignedEmployeeId ?? '',
      nextFollowUpDate: lead.nextFollowUpDate,
      status: lead.status,
    });
    setTouched({});
    setSubmitted(false);
    setAsyncErrors({});
    setView('new');
  }

  async function saveLeadForm(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const errs = await validateLeadContact(form);
    setAsyncErrors(errs);
    const existing = editingId ? leads.find((l) => l.id === editingId) : undefined;
    const minFollowUpDate = existing?.createdAt.slice(0, 10) || todayISO();
    const followDateRes = validateDate(form.nextFollowUpDate, 'Follow-up date', {
      required: false,
      minDate: minFollowUpDate,
      minLabel: showDate(minFollowUpDate),
    });
    if (Object.keys(errs).length > 0 || !followDateRes.ok) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(followDateRes.ok ? formatLeadValidationErrors(errs) : (followDateRes.error ?? 'Invalid follow-up date'));
    }

    const normalizedForm = {
      ...form,
      customerName: form.customerName.trim(),
      mobile: form.mobileCountry === 'IN' ? normalizeIndianMobile(form.mobile) : form.mobile.trim(),
      alternateMobile:
        form.alternateMobile.trim() && form.alternateCountry === 'IN'
          ? normalizeIndianMobile(form.alternateMobile)
          : form.alternateMobile.trim(),
      email: normalizeEmail(form.email),
      address: form.address.trim(),
      pincode: form.pincode.trim(),
      alternateCountry: form.alternateMobile.trim() ? form.alternateCountry : undefined,
    };

    const now = new Date().toISOString();
    const record: Lead = existing
      ? {
          ...existing,
          ...normalizedForm,
          assignedEmployeeId: normalizedForm.assignedEmployeeId || undefined,
          updatedAt: now,
        }
      : {
          id: uid(),
          ...normalizedForm,
          assignedEmployeeId: normalizedForm.assignedEmployeeId || undefined,
          followUpLogs: normalizedForm.nextFollowUpDate
            ? [
                {
                  id: uid(),
                  date: normalizedForm.nextFollowUpDate,
                  action: 'Scheduled',
                  outcome: 'Pending',
                  note: 'Initial follow-up scheduled',
                  byEmployeeId: normalizedForm.assignedEmployeeId || undefined,
                  createdAt: now,
                },
              ]
            : [],
          siteVisits: [],
          createdAt: now,
          updatedAt: now,
        };

    setSubmitting(true);
    try {
      await upsertLead(record);
      setSelectedId(record.id);
      setParams({ id: record.id });
      setView('list');
      toast(existing ? 'Lead updated' : 'Lead created');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to save lead');
    } finally {
      setSubmitting(false);
    }
  }

  async function onReschedule() {
    if (!selected) return;
    const minDate = selected.createdAt.slice(0, 10);
    const check = validateDate(reschedDate, 'Reschedule date', {
      required: true,
      minDate,
      minLabel: showDate(minDate),
    });
    setReschedErr(check.error);
    if (!check.ok) return toast(check.error!);
    const updated = rescheduleFollowUp(selected, reschedDate, reschedNote, selected.assignedEmployeeId);
    await upsertLead(updated);
    setReschedNote('');
    setReschedErr(undefined);
    toast(`Follow-up rescheduled to ${showDate(reschedDate)}`);
  }

  async function onMarkDone() {
    if (!selected) return;
    const minDate = selected.createdAt.slice(0, 10);
    const check = validateDate(doneNextDate, 'Next follow-up date', {
      required: false,
      minDate,
      minLabel: showDate(minDate),
    });
    setDoneNextErr(check.error);
    if (!check.ok) return toast(check.error!);
    const updated = markFollowUpDone(selected, doneOutcome, doneNote, doneNextDate, selected.assignedEmployeeId);
    await upsertLead(updated);
    setDoneNote('');
    setDoneNextDate('');
    setDoneNextErr(undefined);
    toast('Follow-up marked done');
  }

  async function onScheduleVisit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const minDate = selected.createdAt.slice(0, 10);
    const check = validateDate(svDate, 'Visit date', {
      required: true,
      minDate,
      minLabel: showDate(minDate),
    });
    setSvErr(check.error);
    if (!check.ok) return toast(check.error!);
    const visit: SiteVisit = {
      id: uid(),
      scheduledDate: svDate,
      scheduledTime: svTime,
      engineerId: svEngineerId || selected.assignedEmployeeId || undefined,
      address: [selected.address, selected.city].filter(Boolean).join(', '),
      panelSpec: svSpec.trim(),
      loadRequirement: svLoad.trim(),
      notes: svNotes.trim(),
      status: 'Scheduled',
    };
    const updated: Lead = {
      ...selected,
      status: 'Site Visit Scheduled',
      siteVisits: [visit, ...selected.siteVisits],
      updatedAt: new Date().toISOString(),
    };
    await upsertLead(updated);
    setSvSpec('');
    setSvLoad('');
    setSvNotes('');
    toast('Site visit scheduled');
  }

  async function updateVisitStatus(visitId: string, status: SiteVisit['status']) {
    if (!selected) return;
    const now = new Date().toISOString();
    const updated: Lead = {
      ...selected,
      siteVisits: selected.siteVisits.map((v) =>
        v.id === visitId ? { ...v, status, completedAt: status === 'Completed' ? now : v.completedAt } : v,
      ),
      updatedAt: now,
    };
    await upsertLead(updated);
    toast(`Site visit marked ${status}`);
  }

  const f = (k: keyof ReturnType<typeof emptyLeadForm>) => (v: string) => setForm((x) => ({ ...x, [k]: v }));

  if (view === 'new') {
    return (
      <div>
        <div className="page-head">
          <div>
            <div className="breadcrumb">Leads &gt; {editingId ? 'Edit' : 'New'}</div>
            <h1>{editingId ? 'Edit lead' : 'New lead'}</h1>
          </div>
          <button className="btn" onClick={() => setView('list')}>← Back to Leads</button>
        </div>

        <form ref={formRef} onSubmit={saveLeadForm} noValidate>
          <section className="card">
            <h2>Contact details</h2>
            <div className="two-col">
              <div className={`field${fieldErr('customerName') ? ' has-error' : ''}`}>
                <label htmlFor="lead-customer-name">
                  Customer / business name <span className="req">*</span>
                </label>
                <input
                  id="lead-customer-name"
                  value={form.customerName}
                  aria-invalid={Boolean(fieldErr('customerName'))}
                  onChange={(e) => {
                    f('customerName')(e.target.value);
                    setAsyncErrors((prev) => ({ ...prev, customerName: undefined }));
                  }}
                  onBlur={() => touch('customerName')}
                  placeholder="e.g. Suryoday Industrial Panels"
                />
                {fieldErr('customerName') && (
                  <div className="field-err" role="alert">{fieldErr('customerName')}</div>
                )}
              </div>

              <PhoneField
                id="lead-mobile"
                label="Mobile"
                required
                country={form.mobileCountry}
                value={form.mobile}
                placeholder={form.mobileCountry === 'IN' ? '10-digit mobile (6-9)' : 'Digits only'}
                error={fieldErr('mobile')}
                onCountryChange={(iso2) => {
                  setForm((x) => ({ ...x, mobileCountry: iso2 }));
                  setAsyncErrors((prev) => ({ ...prev, mobile: undefined }));
                  touch('mobile');
                }}
                onValueChange={(digits) => {
                  f('mobile')(digits);
                  setAsyncErrors((prev) => ({ ...prev, mobile: undefined }));
                }}
                onBlur={() => touch('mobile')}
              />

              <PhoneField
                id="lead-alt-mobile"
                label="Alternate mobile"
                country={form.alternateCountry}
                value={form.alternateMobile}
                placeholder={form.alternateCountry === 'IN' ? '10-digit mobile (optional)' : 'Digits only (optional)'}
                error={fieldErr('alternateMobile')}
                onCountryChange={(iso2) => {
                  setForm((x) => ({ ...x, alternateCountry: iso2 }));
                  setAsyncErrors((prev) => ({ ...prev, alternateMobile: undefined }));
                  if (form.alternateMobile) touch('alternateMobile');
                }}
                onValueChange={(digits) => {
                  f('alternateMobile')(digits);
                  setAsyncErrors((prev) => ({ ...prev, alternateMobile: undefined }));
                }}
                onBlur={() => touch('alternateMobile')}
              />

              <div className={`field${fieldErr('email') ? ' has-error' : ''}`}>
                <label htmlFor="lead-email">Email</label>
                <input
                  id="lead-email"
                  type="email"
                  value={form.email}
                  aria-invalid={Boolean(fieldErr('email'))}
                  onChange={(e) => {
                    f('email')(e.target.value);
                    setAsyncErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  onBlur={() => touch('email')}
                  placeholder="name@company.com"
                />
                {fieldErr('email') && (
                  <div className="field-err" role="alert">{fieldErr('email')}</div>
                )}
              </div>

              <div className="field full-span">
                <label htmlFor="lead-address">Address</label>
                <textarea
                  id="lead-address"
                  rows={2}
                  value={form.address}
                  onChange={(e) => f('address')(e.target.value)}
                />
              </div>

              <SearchableSelect
                id="lead-country"
                label="Country"
                required
                value={form.country}
                options={countrySelectOptions}
                placeholder="Search country..."
                error={fieldErr('country')}
                onChange={(nextCountry) => {
                  const chosen = nextCountry || DEFAULT_COUNTRY;
                  setForm((x) => ({
                    ...x,
                    country: chosen,
                    state: '',
                    district: '',
                    city: '',
                  }));
                  setAsyncErrors((prev) => ({
                    ...prev,
                    country: undefined,
                    state: undefined,
                    district: undefined,
                    city: undefined,
                    pincode: undefined,
                  }));
                  touch('country');
                }}
                onBlur={() => touch('country')}
              />

              <SearchableSelect
                id="lead-state"
                label="State"
                required={form.country === DEFAULT_COUNTRY || stateOptions.length > 0}
                value={form.state}
                options={stateOptions.map((s) => ({ value: s, label: s }))}
                loading={loadingStates}
                disabled={form.country !== DEFAULT_COUNTRY && !loadingStates && stateOptions.length === 0}
                placeholder={
                  form.country !== DEFAULT_COUNTRY && !loadingStates && stateOptions.length === 0
                    ? 'Not applicable for country'
                    : 'Search state...'
                }
                error={fieldErr('state')}
                onChange={(nextState) => {
                  setForm((x) => ({
                    ...x,
                    state: nextState,
                    district: '',
                    city: '',
                  }));
                  setAsyncErrors((prev) => ({
                    ...prev,
                    state: undefined,
                    district: undefined,
                    city: undefined,
                    pincode: undefined,
                  }));
                  touch('state');
                }}
                onBlur={() => touch('state')}
              />

              <SearchableSelect
                id="lead-district"
                label="District"
                required={form.country === DEFAULT_COUNTRY}
                value={form.district}
                options={districtOptions.map((d) => ({ value: d, label: d }))}
                disabled={
                  form.country !== DEFAULT_COUNTRY || !form.state || districtOptions.length === 0
                }
                placeholder={
                  form.country !== DEFAULT_COUNTRY
                    ? 'Not applicable for selected country'
                    : form.state
                      ? 'Search district...'
                      : 'Select state first'
                }
                error={fieldErr('district')}
                onChange={(nextDistrict) => {
                  setForm((x) => ({
                    ...x,
                    district: nextDistrict,
                    city: '',
                  }));
                  setAsyncErrors((prev) => ({
                    ...prev,
                    district: undefined,
                    city: undefined,
                    pincode: undefined,
                  }));
                  touch('district');
                }}
                onBlur={() => touch('district')}
              />

              <SearchableSelect
                id="lead-city"
                label="City"
                required
                value={form.city}
                options={cityOptions.map((c) => ({ value: c, label: c }))}
                loading={loadingCities}
                disabled={
                  form.country === DEFAULT_COUNTRY
                    ? !form.district
                    : stateOptions.length > 0 && !form.state
                }
                placeholder={
                  form.country === DEFAULT_COUNTRY
                    ? form.district
                      ? 'Search city...'
                      : 'Select district first'
                    : form.state || stateOptions.length === 0
                      ? 'Search city...'
                      : 'Select state first'
                }
                error={fieldErr('city')}
                onChange={(nextCity) => {
                  f('city')(nextCity);
                  setAsyncErrors((prev) => ({ ...prev, city: undefined }));
                  touch('city');
                }}
                onBlur={() => touch('city')}
              />

              <div className={`field${fieldErr('pincode') ? ' has-error' : ''}`}>
                <label htmlFor="lead-pincode">Pincode</label>
                <input
                  id="lead-pincode"
                  value={form.pincode}
                  inputMode={form.country === DEFAULT_COUNTRY ? 'numeric' : 'text'}
                  maxLength={form.country === DEFAULT_COUNTRY ? 6 : 12}
                  aria-invalid={Boolean(fieldErr('pincode'))}
                  onChange={(e) => {
                    const raw = e.target.value;
                    f('pincode')(form.country === DEFAULT_COUNTRY ? digitsOnly(raw).slice(0, 6) : raw);
                    setAsyncErrors((prev) => ({ ...prev, pincode: undefined }));
                  }}
                  onBlur={() => touch('pincode')}
                  placeholder={form.country === DEFAULT_COUNTRY ? '6-digit pincode (optional)' : 'Postal code (optional)'}
                />
                {fieldErr('pincode') && (
                  <div className="field-err" role="alert">{fieldErr('pincode')}</div>
                )}
              </div>
            </div>
          </section>

          <section className="card">
            <h2>Assignment &amp; Follow-up</h2>
            <div className="two-col">
              <div className="field">
                <label>Assign employee (HRMS)</label>
                <select value={form.assignedEmployeeId} onChange={(e) => f('assignedEmployeeId')(e.target.value)}>
                  <option value="">-- Unassigned --</option>
                  {employees.filter((e) => e.active).map((emp) => (
                    <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                  ))}
                </select>
              </div>
              <div className={`field${(submitted || touched.nextFollowUpDate) && !validateDate(form.nextFollowUpDate, 'Follow-up date', { minDate: (editingId ? leads.find((l) => l.id === editingId)?.createdAt.slice(0, 10) : undefined) || today }).ok ? ' has-error' : ''}`}>
                <label htmlFor="lead-followup-date">Follow-up date</label>
                <input
                  id="lead-followup-date"
                  type="date"
                  value={form.nextFollowUpDate}
                  aria-invalid={(submitted || touched.nextFollowUpDate) && !validateDate(form.nextFollowUpDate, 'Follow-up date', { minDate: (editingId ? leads.find((l) => l.id === editingId)?.createdAt.slice(0, 10) : undefined) || today }).ok}
                  onChange={(e) => f('nextFollowUpDate')(e.target.value)}
                  onBlur={() => setTouched((prev) => ({ ...prev, nextFollowUpDate: true }))}
                />
                {(submitted || touched.nextFollowUpDate) && (
                  <FieldError
                    error={
                      validateDate(form.nextFollowUpDate, 'Follow-up date', {
                        minDate: (editingId ? leads.find((l) => l.id === editingId)?.createdAt.slice(0, 10) : undefined) || today,
                        minLabel: showDate((editingId ? leads.find((l) => l.id === editingId)?.createdAt.slice(0, 10) : undefined) || today),
                      }).error
                    }
                  />
                )}
              </div>
              <div className="field">
                <label>Lead source</label>
                <select value={form.source} onChange={(e) => f('source')(e.target.value)}>
                  <option>Direct Call</option>
                  <option>Walk-in</option>
                  <option>Channel Partner</option>
                  <option>Referral</option>
                  <option>Website / WhatsApp</option>
                </select>
              </div>
              <div className="field">
                <label>Status</label>
                <select value={form.status} onChange={(e) => f('status')(e.target.value)}>
                  {Object.keys(STATUS_BADGE).map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
              <div className="field full-span">
                <label>Panel / Project requirement notes</label>
                <textarea rows={2} value={form.requirementNotes} onChange={(e) => f('requirementNotes')(e.target.value)} placeholder="e.g. 400A PCC + APFC panel, 36kA MCCB incomer" />
              </div>
            </div>
          </section>

          <div className="actions sticky">
            <button type="submit" className="btn primary big" disabled={submitting}>
              {submitting ? 'Saving...' : editingId ? 'Save changes' : 'Create lead'}
            </button>
            <button type="button" className="btn" onClick={() => setView('list')}>Cancel</button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &amp; Pre-Sales &gt; Leads</div>
          <h1>Leads &amp; Site Visits</h1>
          <p className="muted">Capture inquiries, assign staff, manage follow-ups, and convert to QuoteDesk quotations.</p>
        </div>
        <button className="btn primary" onClick={openNew}>+ New lead</button>
      </div>

      <div className="split-view">
        <div className="card">
          <div className="inline-form" style={{ marginBottom: 12 }}>
            <div className="field">
              <input placeholder="Search by name, mobile, city or assignee..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </div>
            <div className="field" style={{ maxWidth: 190 }}>
              <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                <option value="ALL">All statuses ({leads.length})</option>
                {Object.keys(STATUS_BADGE).map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
            <div className="field" style={{ maxWidth: 150 }}>
              <input type="date" aria-label="From date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} />
            </div>
            <div className="field" style={{ maxWidth: 150 }}>
              <input type="date" aria-label="To date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} />
            </div>
            {(fromDate || toDate) && (
              <button type="button" className="btn small ghost" onClick={() => { setFromDate(''); setToDate(''); setPage(1); }}>
                Clear dates
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="empty">{leads.length === 0 ? <>No leads yet. Click <strong>+ New lead</strong> to add your first inquiry.</> : 'No leads match your filters.'}</div>
          ) : (
            <>
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Assignee</th>
                    <th>Follow-up</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map((lead) => {
                    const urgency = followUpUrgency(lead, today);
                    const isSel = selected?.id === lead.id;
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => { setSelectedId(lead.id); setParams({ id: lead.id }); }}
                        style={{ cursor: 'pointer', background: isSel ? '#eff4ff' : undefined }}
                      >
                        <td>
                          <div className="strong">{lead.customerName}</div>
                          <div className="desc">{lead.mobile} · {lead.city}</div>
                        </td>
                        <td className="small">{empName(lead.assignedEmployeeId)}</td>
                        <td className="nowrap small">
                          {lead.nextFollowUpDate ? showDate(lead.nextFollowUpDate) : '—'}
                          {urgency === 'overdue' && <div><span className="badge red">Overdue</span></div>}
                          {urgency === 'today' && <div><span className="badge amber">Today</span></div>}
                        </td>
                        <td><span className={`badge ${STATUS_BADGE[lead.status]}`}>{lead.status}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar meta={paged.meta} onPageChange={setPage} />
            </>
          )}
        </div>

        <div>
          {!selected ? (
            <div className="card muted center">Select a lead to manage follow-ups, site visits, or create a quotation.</div>
          ) : (
            <>
              <section className="card">
                <div className="page-head" style={{ marginBottom: 10 }}>
                  <div>
                    <h2 style={{ marginBottom: 2 }}>{selected.customerName}</h2>
                    <div className="small muted">{selected.mobile}{selected.alternateMobile ? ` / ${selected.alternateMobile}` : ''} · {selected.city}</div>
                  </div>
                  <span className={`badge ${STATUS_BADGE[selected.status]}`}>{selected.status}</span>
                </div>
                {selected.address && <p className="small muted" style={{ marginTop: 0 }}>{selected.address}{selected.pincode ? ` - ${selected.pincode}` : ''}</p>}
                {selected.requirementNotes && <p className="small" style={{ background: '#f9fafb', padding: 10, borderRadius: 8 }}>{selected.requirementNotes}</p>}

                <div className="two-col" style={{ marginTop: 10 }}>
                  <div className="field">
                    <label>Assigned Employee</label>
                    <select
                      value={selected.assignedEmployeeId ?? ''}
                      onChange={async (e) => {
                        await upsertLead({ ...selected, assignedEmployeeId: e.target.value || undefined, updatedAt: new Date().toISOString() });
                        toast('Assignee updated');
                      }}
                    >
                      <option value="">-- Unassigned --</option>
                      {employees.filter((e) => e.active).map((emp) => (
                        <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Lead Status</label>
                    <select
                      value={selected.status}
                      onChange={async (e) => {
                        await upsertLead({ ...selected, status: e.target.value as LeadStatus, updatedAt: new Date().toISOString() });
                        toast('Status updated');
                      }}
                    >
                      {Object.keys(STATUS_BADGE).map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>
                </div>

                <div className="actions">
                  <button className="btn primary small" onClick={() => nav(`/new?leadId=${selected.id}`)}>Create Quotation →</button>
                  <button className="btn small" onClick={() => openEdit(selected)}>Edit Details</button>
                  <button
                    className="btn small danger"
                    onClick={() => {
                      if (window.confirm(`Delete lead ${selected.customerName}?`)) removeLead(selected.id);
                    }}
                  >Delete</button>
                </div>

                {quotes.some((q) => q.leadId === selected.id) && (
                  <div className="small" style={{ marginTop: 10 }}>
                    <strong>Linked Quotes: </strong>
                    {quotes.filter((q) => q.leadId === selected.id).map((q) => (
                      <button key={q.id} className="btn small ghost" style={{ padding: '0 6px' }} onClick={() => nav(`/quotes/${q.id}`)}>
                        {q.number || 'Draft'}
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="card">
                <h2>Follow-up Actions</h2>
                <div className="small muted" style={{ marginBottom: 10 }}>
                  Current follow-up: <strong>{selected.nextFollowUpDate ? showDate(selected.nextFollowUpDate) : 'None scheduled'}</strong>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginBottom: 12 }}>
                  <div className="small strong" style={{ marginBottom: 6 }}>Reschedule Follow-up</div>
                  <div className="inline-form">
                    <div className={`field${reschedErr ? ' has-error' : ''}`}>
                      <label>New Date</label>
                      <input
                        type="date"
                        value={reschedDate}
                        aria-invalid={Boolean(reschedErr)}
                        onChange={(e) => {
                          setReschedDate(e.target.value);
                          setReschedErr(undefined);
                        }}
                        onBlur={() =>
                          setReschedErr(
                            validateDate(reschedDate, 'Reschedule date', {
                              required: true,
                              minDate: selected.createdAt.slice(0, 10),
                              minLabel: showDate(selected.createdAt.slice(0, 10)),
                            }).error,
                          )
                        }
                      />
                      <FieldError error={reschedErr} />
                    </div>
                    <div className="field"><label>Reason / Note</label><input value={reschedNote} onChange={(e) => setReschedNote(e.target.value)} placeholder="Customer asked to call back" /></div>
                    <button className="btn small" onClick={onReschedule}>Reschedule</button>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginBottom: 12 }}>
                  <div className="small strong" style={{ marginBottom: 6 }}>Mark Follow-up Done</div>
                  <div className="two-col">
                    <div className="field">
                      <label>Outcome</label>
                      <select value={doneOutcome} onChange={(e) => setDoneOutcome(e.target.value as FollowUpOutcome)}>
                        <option value="Interested">Interested</option>
                        <option value="Site Visit Needed">Site Visit Needed</option>
                        <option value="Quote Requested">Quote Requested</option>
                        <option value="Done">Done</option>
                        <option value="Lost">Lost</option>
                      </select>
                    </div>
                    <div className={`field${doneNextErr ? ' has-error' : ''}`}>
                      <label>Next Follow-up (optional)</label>
                      <input
                        type="date"
                        value={doneNextDate}
                        aria-invalid={Boolean(doneNextErr)}
                        onChange={(e) => {
                          setDoneNextDate(e.target.value);
                          setDoneNextErr(undefined);
                        }}
                        onBlur={() =>
                          setDoneNextErr(
                            validateDate(doneNextDate, 'Next follow-up date', {
                              required: false,
                              minDate: selected.createdAt.slice(0, 10),
                              minLabel: showDate(selected.createdAt.slice(0, 10)),
                            }).error,
                          )
                        }
                      />
                      <FieldError error={doneNextErr} />
                    </div>
                  </div>
                  <div className="inline-form" style={{ marginTop: 8 }}>
                    <div className="field"><input value={doneNote} onChange={(e) => setDoneNote(e.target.value)} placeholder="Call outcome summary..." /></div>
                    <button className="btn primary small" onClick={onMarkDone}>Mark Done</button>
                  </div>
                </div>

                {selected.followUpLogs.length > 0 && (
                  <ul className="timeline">
                    {selected.followUpLogs.slice(0, 6).map((log) => (
                      <li key={log.id}>
                        <div className="strong">{log.action} · {showDate(log.date)} <span className="badge gray">{log.outcome}</span></div>
                        <div className="muted">{log.note}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <h2>Site Visits ({selected.siteVisits.length})</h2>
                <form onSubmit={onScheduleVisit} style={{ marginBottom: 12 }}>
                  <div className="two-col">
                    <div className={`field${svErr ? ' has-error' : ''}`}>
                      <label>Visit Date</label>
                      <input
                        type="date"
                        value={svDate}
                        aria-invalid={Boolean(svErr)}
                        onChange={(e) => {
                          setSvDate(e.target.value);
                          setSvErr(undefined);
                        }}
                        onBlur={() =>
                          setSvErr(
                            validateDate(svDate, 'Visit date', {
                              required: true,
                              minDate: selected.createdAt.slice(0, 10),
                              minLabel: showDate(selected.createdAt.slice(0, 10)),
                            }).error,
                          )
                        }
                      />
                      <FieldError error={svErr} />
                    </div>
                    <div className="field"><label>Time</label><input type="time" value={svTime} onChange={(e) => setSvTime(e.target.value)} /></div>
                    <div className="field">
                      <label>Site Engineer</label>
                      <select value={svEngineerId} onChange={(e) => setSvEngineerId(e.target.value)}>
                        <option value="">Default ({empName(selected.assignedEmployeeId)})</option>
                        {employees.filter((e) => e.active).map((emp) => (
                          <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                        ))}
                      </select>
                    </div>
                    <div className="field"><label>Panel Spec / Load</label><input value={svSpec} onChange={(e) => setSvSpec(e.target.value)} placeholder="400A PCC / 250 kW" /></div>
                    <div className="field full-span"><label>Site Notes</label><input value={svNotes} onChange={(e) => setSvNotes(e.target.value)} placeholder="Incoming cable entry, room dimensions..." /></div>
                  </div>
                  <div className="actions" style={{ marginTop: 10 }}>
                    <button type="submit" className="btn small primary">+ Schedule Site Visit</button>
                  </div>
                </form>

                {selected.siteVisits.length > 0 && (
                  <ul className="timeline">
                    {selected.siteVisits.map((v) => (
                      <li key={v.id}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                          <strong>{showDate(v.scheduledDate)} {v.scheduledTime}</strong>
                          <span className={`badge ${v.status === 'Completed' ? 'green' : v.status === 'Cancelled' ? 'red' : 'amber'}`}>{v.status}</span>
                        </div>
                        <div className="muted">Engineer: {empName(v.engineerId)} {v.panelSpec ? `· ${v.panelSpec}` : ''}</div>
                        {v.notes && <div>{v.notes}</div>}
                        {v.status === 'Scheduled' && (
                          <div className="actions" style={{ marginTop: 8 }}>
                            <button className="btn small" onClick={() => updateVisitStatus(v.id, 'Completed')}>Mark Completed</button>
                            <button className="btn small danger" onClick={() => updateVisitStatus(v.id, 'Cancelled')}>Cancel</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
