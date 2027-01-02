import { useEffect, useId, useRef, useState } from 'react';
import {
  filterDropdownOptions,
  normalizeDropdownDefaultValue,
  normalizeDropdownOptions,
  type DropdownDefinition,
} from '../../../shared/spreadsheet-dropdowns';

/**
 * The two faces of a spreadsheet cell dropdown: the dialog that
 * creates or edits the option list, and the listbox Alt+Down Arrow
 * opens to choose a value. Both are keyboard- and screen-reader-first:
 * the dialog is a labelled modal whose option fields can be added and
 * removed by keyboard, and the listbox filters as the user types,
 * moves with the arrow keys, selects with Enter, and cancels with
 * Escape, returning focus to the cell either way (the view owns that
 * focus return).
 */

interface DialogProps {
  /** Cell reference for the title, e.g. "B2". */
  cellReference: string;
  /** Existing options when editing; empty when creating. */
  initialOptions: string[];
  /** Existing Default Value when editing; empty when creating. */
  initialDefaultValue?: string;
  onSave: (definition: DropdownDefinition) => void;
  onCancel: () => void;
}

export function SpreadsheetDropdownDialog({
  cellReference,
  initialOptions,
  initialDefaultValue = '',
  onSave,
  onCancel,
}: DialogProps) {
  const [defaultValue, setDefaultValue] = useState(initialDefaultValue);
  const [options, setOptions] = useState<string[]>(() => (initialOptions.length > 0 ? [...initialOptions] : ['', '']));
  const [error, setError] = useState('');
  const titleId = useId();
  const descriptionId = useId();
  const defaultValueRef = useRef<HTMLInputElement | null>(null);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = useRef<number | 'add' | null>(null);

  // Focus the Default Value field when the dialog opens: it is the
  // first field, the label the cell shows and speaks before a value
  // is chosen, so a keyboard user lands on it first.
  useEffect(() => {
    defaultValueRef.current?.focus();
  }, []);

  // After adding or removing a field, put focus where the user's
  // place in the list is: the new field, or the field that took the
  // removed one's place (the Add button when the list is empty).
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null) return;
    pendingFocusRef.current = null;
    if (pending === 'add') addButtonRef.current?.focus();
    else inputRefs.current[Math.min(pending, options.length - 1)]?.focus();
  }, [options.length]);

  const addOption = () => {
    pendingFocusRef.current = options.length;
    setOptions((current) => [...current, '']);
  };

  const removeOption = (index: number) => {
    pendingFocusRef.current = options.length <= 1 ? 'add' : index;
    setOptions((current) => current.filter((_, entry) => entry !== index));
  };

  const save = () => {
    const cleaned = normalizeDropdownOptions(options);
    if (cleaned.length === 0) {
      setError('Add at least one option for the dropdown.');
      inputRefs.current[0]?.focus();
      return;
    }
    onSave({ options: cleaned, defaultValue: normalizeDropdownDefaultValue(defaultValue) });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="global-context-menu"
      style={{ left: '50%', top: '15%', transform: 'translateX(-50%)' }}
      onKeyDown={(event) => {
        if (event.key === 'Tab') {
          // Modal: Tab cycles inside the dialog instead of leaving
          // for the grid underneath.
          const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, button')).filter(
            (element) => !element.hasAttribute('disabled'),
          );
          const index = focusable.indexOf(document.activeElement as HTMLElement);
          event.preventDefault();
          const next = event.shiftKey
            ? (index - 1 + focusable.length) % focusable.length
            : (index + 1) % focusable.length;
          focusable[next]?.focus();
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
        // Keys inside the dialog stay inside it: the grid and the
        // app's global handler must not act underneath.
        event.stopPropagation();
      }}
    >
      <h2 id={titleId}>
        {initialOptions.length > 0 ? 'Edit dropdown' : 'Create dropdown'} for cell {cellReference}
      </h2>
      <p id={descriptionId}>
        The Default Value is the label shown and spoken for the cell while no option has been chosen; leave it blank to
        use Select. Type one option in each field below it. The cell will offer these options in a list, opened with
        Alt+Down Arrow, and only a value from the list can be chosen.
      </p>
      <p>
        <label>
          Default Value{' '}
          <input ref={defaultValueRef} value={defaultValue} onChange={(event) => setDefaultValue(event.target.value)} />
        </label>
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {options.map((option, index) => (
        <p key={index}>
          <label>
            Option {index + 1}{' '}
            <input
              ref={(element) => {
                inputRefs.current[index] = element;
              }}
              value={option}
              onChange={(event) =>
                setOptions((current) => current.map((entry, at) => (at === index ? event.target.value : entry)))
              }
            />
          </label>{' '}
          <button type="button" aria-label={`Remove option ${index + 1}`} onClick={() => removeOption(index)}>
            Remove
          </button>
        </p>
      ))}
      <p>
        <button type="button" ref={addButtonRef} onClick={addOption}>
          Add option
        </button>
      </p>
      <p>
        <button type="button" onClick={save}>
          {initialOptions.length > 0 ? 'Save dropdown' : 'Create dropdown'}
        </button>{' '}
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </p>
    </div>
  );
}

interface ListProps {
  cellReference: string;
  options: string[];
  /** The cell's current value, highlighted first when it is in the list. */
  currentValue: string;
  /** A character typed on the cell that opened the list, as the starting filter. */
  initialFilter?: string;
  onSelect: (value: string) => void;
  onCancel: () => void;
}

export function SpreadsheetDropdownList({
  cellReference,
  options,
  currentValue,
  initialFilter = '',
  onSelect,
  onCancel,
}: ListProps) {
  const [filter, setFilter] = useState(initialFilter);
  const visible = filterDropdownOptions(options, filter);
  const [activeIndex, setActiveIndex] = useState(() => {
    if (initialFilter) return 0;
    const at = options.indexOf(currentValue);
    return at >= 0 ? at : 0;
  });
  const listRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  const optionId = (index: number) => `${baseId}-option-${index}`;
  const clampedActive = visible.length === 0 ? -1 : Math.min(activeIndex, visible.length - 1);

  useEffect(() => {
    listRef.current?.focus();
  }, []);

  const applyFilter = (nextFilter: string) => {
    setFilter(nextFilter);
    setActiveIndex(0);
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      tabIndex={-1}
      aria-label={
        filter
          ? `Choose a value for cell ${cellReference}. Showing options starting with ${filter}.`
          : `Choose a value for cell ${cellReference}. Type to filter the options.`
      }
      aria-activedescendant={clampedActive >= 0 ? optionId(clampedActive) : undefined}
      className="global-context-menu"
      style={{ left: '50%', top: '25%', transform: 'translateX(-50%)' }}
      onKeyDown={(event) => {
        // Ctrl+S still reaches the app's save command with the list
        // open, like the cell menus: stopping it here made Ctrl+S
        // silent — no save and no announcement.
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') return;
        event.stopPropagation();
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault();
          onCancel();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          const chosen = visible[clampedActive];
          if (chosen !== undefined) onSelect(chosen);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (visible.length === 0) return;
          const step = event.key === 'ArrowDown' ? 1 : -1;
          setActiveIndex((clampedActive + step + visible.length) % visible.length);
        } else if (event.key === 'Home') {
          event.preventDefault();
          setActiveIndex(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          setActiveIndex(Math.max(0, visible.length - 1));
        } else if (event.key === 'Backspace') {
          event.preventDefault();
          applyFilter(filter.slice(0, -1));
        } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          // Typing filters to the options starting with the typed
          // characters, Excel-style.
          event.preventDefault();
          applyFilter(filter + event.key);
        }
      }}
    >
      {visible.length === 0 ? (
        <p role="option" aria-selected={false} aria-disabled="true">
          No options start with {filter}.
        </p>
      ) : (
        visible.map((option, index) => (
          <p
            key={option}
            id={optionId(index)}
            role="option"
            aria-selected={index === clampedActive}
            onClick={() => onSelect(option)}
          >
            {option}
          </p>
        ))
      )}
    </div>
  );
}
