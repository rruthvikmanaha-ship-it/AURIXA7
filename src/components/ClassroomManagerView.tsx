import { useMemo, useState } from 'react';
import { Accessibility, Building2, Navigation, Plus, Save, Search, Trash2 } from 'lucide-react';
import { BUILDINGS, PORTAL_SECTIONS } from '../data/campusData';
import {
  deleteClassroomDetailDoc,
  saveClassroomDetailDoc,
} from '../services/firestoreService';
import type { ClassroomDetail } from '../types/campus';

interface ClassroomManagerViewProps {
  classrooms: ClassroomDetail[];
  uid: string;
  canWrite: boolean;
  onLocateBuilding?: (buildingId: string) => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConfirmDelete?: (title: string, action: () => Promise<void>) => void;
}

const ROOM_TYPES: Array<ClassroomDetail['roomType']> = [
  'Classroom',
  'Computer Lab',
  'Seminar Hall',
  'Faculty Cabin',
];
const ROOM_STATUSES: Array<ClassroomDetail['status']> = [
  'Available',
  'Occupied',
  'Maintenance',
];

export function ClassroomManagerView({
  classrooms,
  uid,
  canWrite,
  onLocateBuilding,
  onToast,
  onConfirmDelete,
}: ClassroomManagerViewProps) {
  const [search, setSearch] = useState('');
  const [buildingFilter, setBuildingFilter] = useState('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<{
    roomNumber: string;
    buildingId: string;
    floor: string;
    capacity: number;
    roomType: ClassroomDetail['roomType'];
    allottedSection: string;
    facilities: string;
    wheelchairAccessible: boolean;
    hasElevator: boolean;
    status: ClassroomDetail['status'];
  }>({
    roomNumber: '',
    buildingId: 'new',
    floor: 'Floor 1',
    capacity: 60,
    roomType: 'Classroom',
    allottedSection: 'AIML-B',
    facilities: 'Projector, Smart Board, Lift Access',
    wheelchairAccessible: true,
    hasElevator: true,
    status: 'Available',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classrooms.filter((room) => {
      if (buildingFilter !== 'ALL' && room.buildingId !== buildingFilter) return false;
      if (!q) return true;
      return (
        room.roomNumber.toLowerCase().includes(q) ||
        room.buildingName.toLowerCase().includes(q) ||
        (room.allottedSection || '').toLowerCase().includes(q) ||
        (room.facilities || '').toLowerCase().includes(q)
      );
    });
  }, [classrooms, search, buildingFilter]);

  const handleLoadForEdit = (room: ClassroomDetail) => {
    setEditingId(room.id);
    setForm({
      roomNumber: room.roomNumber,
      buildingId: room.buildingId,
      floor: room.floor,
      capacity: room.capacity,
      roomType: room.roomType,
      allottedSection: room.allottedSection || '',
      facilities: room.facilities || '',
      wheelchairAccessible: room.wheelchairAccessible,
      hasElevator: room.hasElevator,
      status: room.status,
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setForm({
      roomNumber: '',
      buildingId: 'new',
      floor: 'Floor 1',
      capacity: 60,
      roomType: 'Classroom',
      allottedSection: 'AIML-B',
      facilities: 'Projector, Smart Board',
      wheelchairAccessible: true,
      hasElevator: true,
      status: 'Available',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onToast(
        'Staff login required to update Classroom Details.',
        'info'
      );
      return;
    }
    if (!form.roomNumber.trim()) {
      onToast('Enter a room number or hall name.', 'error');
      return;
    }
    const building = BUILDINGS.find((b) => b.id === form.buildingId) || BUILDINGS[0];
    setSaving(true);
    try {
      await saveClassroomDetailDoc(uid, {
        id: editingId || '',
        roomNumber: form.roomNumber.trim(),
        buildingId: building.id,
        buildingName: building.name,
        floor: form.floor.trim() || 'Floor 1',
        capacity: Number(form.capacity) || 60,
        roomType: form.roomType,
        allottedSection: form.allottedSection.trim(),
        facilities: form.facilities.trim(),
        wheelchairAccessible: form.wheelchairAccessible,
        hasElevator: form.hasElevator,
        status: form.status,
      });
      onToast(
        editingId
          ? `Updated Classroom ${form.roomNumber} (${building.name}).`
          : `Added Classroom ${form.roomNumber} (${building.name}).`,
        'success'
      );
      resetForm();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save classroom.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (room: ClassroomDetail) => {
    if (!canWrite) {
      onToast('Verified HOD/Admin role required to delete classrooms.', 'info');
      return;
    }
    const runDelete = async () => {
      await deleteClassroomDetailDoc(room.id);
      onToast(`Removed Room ${room.roomNumber}.`, 'success');
    };
    if (onConfirmDelete) {
      onConfirmDelete(`Delete classroom "${room.roomNumber}" in ${room.buildingName}?`, runDelete);
    } else {
      void runDelete();
    }
  };

  return (
    <div className="space-y-3">
      {/* Add / Edit Classroom Details Form */}
      <form
        onSubmit={handleSave}
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-[#1F3D2B]" />
            {editingId ? `Edit Classroom (${form.roomNumber})` : 'Add / Manage Classroom Details'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            type="text"
            required
            placeholder="Room No. (e.g. 103, 203 Lab)"
            value={form.roomNumber}
            onChange={(e) => setForm((p) => ({ ...p, roomNumber: e.target.value }))}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
          />
          <select
            value={form.buildingId}
            onChange={(e) => {
              const b = BUILDINGS.find((item) => item.id === e.target.value);
              setForm((p) => ({
                ...p,
                buildingId: e.target.value,
                hasElevator: Boolean(b?.hasElevator),
                wheelchairAccessible: Boolean(b?.wheelchairAccessible),
              }));
            }}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white font-semibold"
          >
            {BUILDINGS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Floor (e.g. Floor 1)"
            value={form.floor}
            onChange={(e) => setForm((p) => ({ ...p, floor: e.target.value }))}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            min={1}
            max={1000}
            placeholder="Capacity"
            value={form.capacity}
            onChange={(e) => setForm((p) => ({ ...p, capacity: Number(e.target.value) || 60 }))}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
          />
          <select
            value={form.roomType}
            onChange={(e) =>
              setForm((p) => ({
                ...p,
                roomType: e.target.value as ClassroomDetail['roomType'],
              }))
            }
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            {ROOM_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            value={form.allottedSection}
            onChange={(e) => setForm((p) => ({ ...p, allottedSection: e.target.value }))}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="ALL">Shared / All Sections</option>
            {PORTAL_SECTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={form.status}
            onChange={(e) =>
              setForm((p) => ({ ...p, status: e.target.value as ClassroomDetail['status'] }))
            }
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white font-semibold"
          >
            {ROOM_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Facilities (Projector, AC, Smart Board)"
            value={form.facilities}
            onChange={(e) => setForm((p) => ({ ...p, facilities: e.target.value }))}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.wheelchairAccessible}
                onChange={(e) =>
                  setForm((p) => ({ ...p, wheelchairAccessible: e.target.checked }))
                }
              />
              <span>Wheelchair Accessible</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.hasElevator}
                onChange={(e) => setForm((p) => ({ ...p, hasElevator: e.target.checked }))}
              />
              <span>Elevator / Lift Access</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1F3D2B] text-white text-xs font-bold hover:bg-[#172e20] cursor-pointer disabled:opacity-60"
          >
            {editingId ? <Save className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {saving ? 'Saving...' : editingId ? 'Update Classroom' : 'Add Classroom'}
          </button>
        </div>
      </form>

      {/* Classroom Directory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
          <div className="text-xs font-bold text-slate-900">
            Campus Classrooms &amp; Labs ({filtered.length})
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Filter rooms..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="rounded-lg border border-slate-300 pl-7 pr-2.5 py-1 text-xs bg-white"
              />
            </div>
            <select
              value={buildingFilter}
              onChange={(e) => setBuildingFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs bg-white font-semibold"
            >
              <option value="ALL">All Buildings</option>
              {BUILDINGS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <th className="px-3 py-2">Room</th>
                <th className="px-3 py-2">Building &amp; Floor</th>
                <th className="px-3 py-2">Type &amp; Section</th>
                <th className="px-3 py-2 text-center">Cap.</th>
                <th className="px-3 py-2">Facilities &amp; Access</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((room) => (
                <tr key={room.id} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2 font-mono font-bold text-slate-900">
                    {room.roomNumber}
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-800">{room.buildingName}</div>
                    <div className="text-[11px] text-slate-500">{room.floor}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-800">{room.roomType}</div>
                    <div className="text-[11px] text-slate-500">
                      {room.allottedSection || 'Shared'}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-center font-mono font-semibold tabular-nums">
                    {room.capacity}
                  </td>
                  <td className="px-3 py-2">
                    <div className="text-slate-700">{room.facilities || 'Standard'}</div>
                    {room.wheelchairAccessible && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0d9488] mt-0.5">
                        <Accessibility className="w-3 h-3" />
                        {room.hasElevator ? 'Ramp + Lift' : 'Ground Step-Free'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        room.status === 'Available'
                          ? 'bg-emerald-50 text-emerald-700'
                          : room.status === 'Occupied'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {room.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {onLocateBuilding && (
                        <button
                          type="button"
                          onClick={() => onLocateBuilding(room.buildingId)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700 hover:border-[#2563eb] hover:text-[#2563eb] cursor-pointer"
                        >
                          <Navigation className="w-3 h-3" />
                          Map
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleLoadForEdit(room)}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Edit
                      </button>
                      {!room.id.startsWith('seed-') && (
                        <button
                          type="button"
                          onClick={() => handleDelete(room)}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Delete classroom"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
