import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as FlagIcons from 'country-flag-icons/react/3x2';
import { digitsOnly } from '../lib/leadValidation';
import { getCountryByIso2, getCountryOptions } from '../lib/locations';
import { normalizeIndianMobile } from '../lib/validation';
import { FieldError } from './FieldError';

type FlagComponent = (props: React.HTMLAttributes<HTMLElement & SVGElement> & React.SVGAttributes<HTMLElement & SVGElement>) => React.JSX.Element;

export function CountryFlag({ iso2 }: { iso2: string }) {
  const code = iso2.trim().toUpperCase();
  const Icon = (FlagIcons as Record<string, FlagComponent | undefined>)[code];
  if (!Icon) {
    return <span className="country-flag-fallback">{code || '--'}</span>;
  }
  return <Icon className="country-flag" aria-hidden="true" />;
}

interface PhoneFieldProps {
  id: string;
  label: string;
  required?: boolean;
  country: string;
  value: string;
  placeholder?: string;
  error?: string;
  onCountryChange: (iso2: string) => void;
  onValueChange: (digits: string) => void;
  onBlur?: () => void;
}

export function PhoneField({
  id,
  label,
  required,
  country,
  value,
  placeholder,
  error,
  onCountryChange,
  onValueChange,
  onBlur,
}: PhoneFieldProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const countries = useMemo(() => getCountryOptions(), []);
  const currentCountry = useMemo(
    () => getCountryByIso2(country) ?? countries[0],
    [country, countries],
  );

  const filteredCountries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return countries;
    const clean = q.replace(/^\+/, '');
    return countries.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.iso2.toLowerCase().includes(q) ||
        c.callingCode.includes(clean),
    );
  }, [countries, query]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  return (
    <div className={`field${error ? ' has-error' : ''}`} ref={wrapRef}>
      <label htmlFor={id}>
        {label} {required && <span className="req">*</span>}
      </label>
      <div className="phone-wrap">
        <button
          type="button"
          className="phone-code-btn"
          aria-label={`${label} country code`}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <CountryFlag iso2={currentCountry.iso2} />
          <span>+{currentCountry.callingCode}</span>
          <span aria-hidden="true" style={{ fontSize: 10, color: '#6b7280' }}>▾</span>
        </button>
        <input
          id={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          value={value}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          onChange={(e) => {
            const raw = e.target.value;
            onValueChange(
              currentCountry.iso2 === 'IN'
                ? digitsOnly(normalizeIndianMobile(raw))
                : digitsOnly(raw),
            );
          }}
          onBlur={onBlur}
        />
        {open && (
          <div className="combo-pop" role="listbox" aria-label="Select country calling code">
            <div className="combo-search-head">
              <input
                ref={searchRef}
                type="text"
                value={query}
                placeholder="Search country or +code..."
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setOpen(false);
                    setQuery('');
                  } else if (e.key === 'Enter' && filteredCountries.length > 0) {
                    e.preventDefault();
                    onCountryChange(filteredCountries[0].iso2);
                    setOpen(false);
                    setQuery('');
                  }
                }}
              />
            </div>
            <ul className="combo-list">
              {filteredCountries.length === 0 ? (
                <li className="empty-opt">No matching country</li>
              ) : (
                filteredCountries.map((c) => (
                  <li
                    key={c.iso2}
                    role="option"
                    aria-selected={c.iso2 === currentCountry.iso2}
                    className={c.iso2 === currentCountry.iso2 ? 'active' : ''}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onCountryChange(c.iso2);
                      setOpen(false);
                      setQuery('');
                    }}
                  >
                    <span className="combo-opt-main">
                      <CountryFlag iso2={c.iso2} />
                      <span>{c.name} ({c.iso2})</span>
                    </span>
                    <span className="muted">+{c.callingCode}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        )}
      </div>
      <FieldError error={error} />
    </div>
  );
}

interface SearchableOption {
  value: string;
  label: string;
  hint?: string;
  flagIso2?: string;
}

interface SearchableSelectProps {
  id: string;
  label: string;
  required?: boolean;
  value: string;
  options: readonly SearchableOption[];
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}

export function SearchableSelect({
  id,
  label,
  required,
  value,
  options,
  placeholder,
  disabled,
  loading,
  error,
  onChange,
  onBlur,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value],
  );
  const selectedLabel = selectedOption ? selectedOption.label : value;
  const showInputFlag = Boolean(!open && selectedOption?.flagIso2);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const prefix: SearchableOption[] = [];
    const contains: SearchableOption[] = [];
    for (const o of options) {
      const lbl = o.label.toLowerCase();
      const val = o.value.toLowerCase();
      const h = o.hint?.toLowerCase() ?? '';
      if (lbl.startsWith(q) || val.startsWith(q)) {
        prefix.push(o);
      } else if (lbl.includes(q) || val.includes(q) || h.includes(q)) {
        contains.push(o);
      }
    }
    return [...prefix, ...contains];
  }, [options, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, options]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  function selectOption(opt: SearchableOption) {
    onChange(opt.value);
    setOpen(false);
    setQuery('');
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (filtered[activeIdx]) {
        selectOption(filtered[activeIdx]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
  }

  return (
    <div className={`field${error ? ' has-error' : ''}`} ref={wrapRef}>
      <label htmlFor={id}>
        {label} {required && <span className="req">*</span>}
      </label>
      <div className="combo-wrap">
        <div className={`combo-input-wrap${showInputFlag ? ' has-flag' : ''}`}>
          {showInputFlag && selectedOption?.flagIso2 && (
            <span className="combo-flag-prefix">
              <CountryFlag iso2={selectedOption.flagIso2} />
            </span>
          )}
          <input
            id={id}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-invalid={Boolean(error)}
            disabled={disabled}
            placeholder={loading ? 'Loading...' : placeholder}
            value={open ? query : selectedLabel}
            onFocus={() => {
              if (!disabled) {
                setOpen(true);
                setQuery('');
              }
            }}
            onClick={() => {
              if (!disabled && !open) {
                setOpen(true);
                setQuery('');
              }
            }}
            onChange={(e) => {
              if (!open) setOpen(true);
              setQuery(e.target.value);
            }}
            onBlur={() => {
              // Wait briefly so option mousedown completes before closing/blurring.
              setTimeout(() => {
                if (wrapRef.current && !wrapRef.current.contains(document.activeElement)) {
                  setOpen(false);
                  setQuery('');
                  onBlur?.();
                }
              }, 0);
            }}
            onKeyDown={handleKeyDown}
          />
          {value && !disabled && (
            <button
              type="button"
              className="combo-clear"
              aria-label={`Clear ${label}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onChange('');
                setQuery('');
                setOpen(true);
              }}
            >
              ×
            </button>
          )}
          <span className="combo-caret" aria-hidden="true">▾</span>
        </div>

        {open && !disabled && (
          <div className="combo-pop">
            <ul className="combo-list" role="listbox" aria-label={label}>
              {loading ? (
                <li className="empty-opt">Loading options...</li>
              ) : filtered.length === 0 ? (
                <li className="empty-opt">No matching options</li>
              ) : (
                filtered.map((opt, idx) => (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={opt.value === value}
                    className={
                      opt.value === value || idx === activeIdx ? 'active' : ''
                    }
                    onMouseEnter={() => setActiveIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(opt);
                    }}
                  >
                    <span className="combo-opt-main">
                      {opt.flagIso2 && <CountryFlag iso2={opt.flagIso2} />}
                      <span>{opt.label}</span>
                    </span>
                    {opt.hint && <span className="muted">{opt.hint}</span>}
                  </li>
                ))
              )}
            </ul>
          </div>
        )}
      </div>
      <FieldError error={error} />
    </div>
  );
}
