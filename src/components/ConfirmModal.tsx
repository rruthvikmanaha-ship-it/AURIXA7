import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

export interface PromptModalState {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  inputLabel?: string;
  inputPlaceholder?: string;
  defaultValue?: string;
  onConfirm: (value: string) => void | Promise<void>;
}

interface ConfirmModalProps {
  modal: PromptModalState | null;
  onClose: () => void;
}

export function ConfirmModal({ modal, onClose }: ConfirmModalProps) {
  const [inputValue, setInputValue] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (modal) {
      setInputValue(modal.defaultValue || '');
      setSubmitting(false);
    }
  }, [modal]);

  if (!modal) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await modal.onConfirm(inputValue.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="confirm-modal-title" className="text-base font-bold text-slate-900">
              {modal.title}
            </h3>
            <p className="text-sm text-slate-600 mt-1">{modal.description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {modal.inputLabel && (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              {modal.inputLabel}
            </label>
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={modal.inputPlaceholder || ''}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/30 focus:border-[#1F3D2B]"
              autoFocus
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {modal.cancelLabel || 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className={`px-3.5 py-2 rounded-lg text-sm font-semibold text-white transition cursor-pointer disabled:opacity-60 ${
              modal.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#1F3D2B] hover:bg-[#172e20]'
            }`}
          >
            {submitting ? 'Saving...' : modal.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
