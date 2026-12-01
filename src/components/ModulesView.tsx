import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CAMPUS_MODULES } from '../data/campusData';
import type { CampusModuleName, CampusModuleRecord } from '../types/campus';
import {
  createCampusModuleRecordDoc,
  deleteCampusModuleRecordDoc,
} from '../services/firestoreService';

interface ModulesViewProps {
  moduleName: CampusModuleName;
  records: CampusModuleRecord[];
  uid: string;
  canManage: boolean;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConfirmDelete: (title: string, onConfirm: () => Promise<void>) => void;
}

export function ModulesView({
  moduleName,
  records,
  uid,
  canManage,
  onToast,
  onConfirmDelete,
}: ModulesViewProps) {
  const def = CAMPUS_MODULES[moduleName];
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const moduleRecords = records.filter((r) => r.moduleName === moduleName);
  const displayRows =
    moduleRecords.length > 0
      ? moduleRecords.map((r) => ({ id: r.id, values: r.values, isSeed: false }))
      : def.seed.map((values, idx) => ({ id: `seed-${idx}`, values, isSeed: true }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) {
      onToast('Only campus administrators/staff can add module records.', 'error');
      return;
    }
    setSaving(true);
    try {
      const values = def.fields.map((f) => formValues[f.key]?.trim() || '—');
      await createCampusModuleRecordDoc(uid, moduleName, values);
      setFormValues({});
      onToast(`${moduleName} record saved.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save module record.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{def.name}</h2>
          <p className="text-sm text-slate-600 mt-0.5">{def.desc}</p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-2xl font-bold text-slate-900">{displayRows.length}</div>
          <div className="text-xs font-medium text-slate-500">
            {moduleRecords.length > 0 ? 'Campus Records' : 'Baseline Records'}
          </div>
        </div>
      </div>

      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <h3 className="text-sm font-bold text-slate-900">Add {moduleName} Entry</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {def.fields.map((field) => (
              <div key={field.key} className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  {field.label}
                </label>
                <input
                  type={field.type}
                  required
                  value={formValues[field.key] || ''}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F3D2B]/25 focus:border-[#1F3D2B]"
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-sm font-semibold hover:bg-[#172e20] transition cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save Record'}
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600">
          Student access is view-only here. Sign in with a campus administrator account to add or modify {moduleName} entries.
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-500">
                {def.fields.map((f) => (
                  <th key={f.key} className="px-4 py-3 whitespace-nowrap">
                    {f.label}
                  </th>
                ))}
                {canManage && <th className="px-4 py-3 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayRows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70">
                  {def.fields.map((f, idx) => (
                    <td key={`${row.id}-${f.key}`} className="px-4 py-3 text-slate-800 tabular-nums">
                      {row.values[idx] || '—'}
                    </td>
                  ))}
                  {canManage && (
                    <td className="px-4 py-3 text-right">
                      {row.isSeed ? (
                        <span className="text-xs text-slate-400">Default</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            onConfirmDelete(`Delete this ${moduleName} entry?`, async () => {
                              await deleteCampusModuleRecordDoc(row.id);
                              onToast('Record deleted.', 'success');
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
