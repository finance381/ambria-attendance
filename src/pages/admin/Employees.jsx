import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../lib/supabase'
import EmployeeImport from '../../components/EmployeeImport'
import DeptPicker from '../../components/DeptPicker'

var ROLES = ['staff', 'supervisor', 'manager', 'admin']

var TAB_OPTIONS = [
  { id: 'home', label: 'Home' },
  { id: 'attendance', label: 'My Attendance' },
  { id: 'claims', label: 'Claims' },
  { id: 'claims_approve', label: 'Approve Claims (mobile)' },
  { id: 'team', label: 'Team Punch' },
  { id: 'dept', label: 'My Department' },
  { id: 'dar', label: 'DAR Writer' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'leave_override', label: 'Leave Override' },
  { id: 'tasks', label: 'My Tasks' },
]

var DEFAULT_TABS = {
  staff: ['home', 'attendance', 'claims'],
  supervisor: ['home', 'attendance', 'claims', 'team'],
  manager: ['home', 'attendance', 'claims', 'team', 'dept', 'analysis'],
  admin: ['home', 'attendance', 'claims', 'team', 'dept', 'dar', 'analysis'],
}

export default function Employees() {
  var [employees, setEmployees] = useState([])
  var [departments, setDepartments] = useState([])
  var [loading, setLoading] = useState(true)
  var [search, setSearch] = useState('')
  var [deptFilter, setDeptFilter] = useState('')
  var [showAdd, setShowAdd] = useState(false)
  var [editId, setEditId] = useState(null)
  var [resetId, setResetId] = useState(null)
  var [deactivateTarget, setDeactivateTarget] = useState(null)
  var [deleteTarget, setDeleteTarget] = useState(null)
  var [deleteResult, setDeleteResult] = useState(null)
  var [saving, setSaving] = useState(false)
  var [toast, setToast] = useState('')
  var [showImport, setShowImport] = useState(false)
  var [selected, setSelected] = useState({})
  var [bulkAction, setBulkAction] = useState(null) // 'deactivate' | 'department' | 'role' | null
  var [bulkDept, setBulkDept] = useState('')
  var [bulkRole, setBulkRole] = useState('staff')
  var [bulkSaving, setBulkSaving] = useState(false)
  var [sortCol, setSortCol] = useState('name')
  var [sortDir, setSortDir] = useState('asc')

  var [form, setForm] = useState({
    name: '', phone: '', department_id: '', role: 'staff', designation: '', date_of_joining: '', dar_required: false, visible_tabs: [], expected_hours: '', continue_enabled: false
  })
  var [formError, setFormError] = useState('')
  var [mgrDepts, setMgrDepts] = useState([])
  var [mgrDeptSaving, setMgrDeptSaving] = useState(false)

  var [newPassword, setNewPassword] = useState('')
  var [resetError, setResetError] = useState('')

  var showToast = useCallback(function (msg) {
    setToast(msg)
    setTimeout(function () { setToast('') }, 2500)
  }, [])

  var loadAll = useCallback(async function () {
    var [empRes, deptRes] = await Promise.all([
      supabase.from('employees')
        .select('id, emp_code, name, phone, department_id, role, designation, date_of_joining, dar_required, active, visible_tabs, expected_hours, continue_enabled')
        .eq('is_casual', false).order('created_at', { ascending: false }),
      supabase.from('departments').select('id, name').eq('active', true).order('name')
    ])
    setEmployees(empRes.data || [])
    setDepartments(deptRes.data || [])
    setLoading(false)
  }, [])

  useEffect(function () { loadAll() }, [loadAll])

  var selectedIds = Object.keys(selected).filter(function (k) { return selected[k] })
  var selectedCount = selectedIds.length

  function toggleSelect(id) {
    setSelected(function (prev) {
      var next = Object.assign({}, prev)
      next[id] = !next[id]
      return next
    })
  }

  function toggleSelectAll() {
    if (selectedCount === filtered.length && filtered.length > 0) {
      setSelected({})
    } else {
      var next = {}
      filtered.forEach(function (e) { next[e.id] = true })
      setSelected(next)
    }
  }

  function clearSelection() {
    setSelected({})
    setBulkAction(null)
  }

  async function handleBulkDeactivate() {
    setBulkSaving(true)
    var { data, error } = await supabase.rpc('bulk_update_employees', {
      p_ids: selectedIds, p_action: 'deactivate', p_payload: {}
    })
    setBulkSaving(false)
    if (error || (data && data.error)) {
      showToast('Error: ' + ((data && data.error) || error.message))
    } else {
      showToast(data.updated + ' employees deactivated')
    }
    clearSelection()
    loadAll()
  }

  async function handleBulkReactivate() {
    setBulkSaving(true)
    var { data, error } = await supabase.rpc('bulk_update_employees', {
      p_ids: selectedIds, p_action: 'reactivate', p_payload: {}
    })
    setBulkSaving(false)
    if (error || (data && data.error)) {
      showToast('Error: ' + ((data && data.error) || error.message))
    } else {
      showToast(data.updated + ' employees reactivated')
    }
    clearSelection()
    loadAll()
  }

  async function handleBulkDepartment() {
    if (!bulkDept) return
    setBulkSaving(true)
    var { data, error } = await supabase.rpc('bulk_update_employees', {
      p_ids: selectedIds, p_action: 'department', p_payload: { department_id: Number(bulkDept) }
    })
    setBulkSaving(false)
    if (error || (data && data.error)) {
      showToast('Error: ' + ((data && data.error) || error.message))
    } else {
      showToast(data.updated + ' employees reassigned')
    }
    clearSelection()
    loadAll()
  }

  async function handleBulkRole() {
    setBulkSaving(true)
    var { data, error } = await supabase.rpc('bulk_update_employees', {
      p_ids: selectedIds, p_action: 'role', p_payload: { role: bulkRole }
    })
    setBulkSaving(false)
    if (error || (data && data.error)) {
      showToast('Error: ' + ((data && data.error) || error.message))
    } else {
      showToast(data.updated + ' roles updated')
    }
    clearSelection()
    loadAll()
  }

  // Smart search: every word typed must match somewhere (name, code,
  // department, designation, role or phone), in any order, any case. So
  // "rah kit" finds Rahul in Kitchen. Number words are matched against the
  // phone digits, ignoring spaces, dashes and a leading +91.
  var searchWords = search.toLowerCase().trim().split(/\s+/).filter(Boolean)
  var filtered = employees.filter(function (e) {
    if (deptFilter && String(e.department_id) !== deptFilter) return false
    if (!searchWords.length) return true
    var text = [e.name, e.emp_code, deptName(e.department_id), e.designation, e.role]
      .join(' ').toLowerCase()
    var phoneDigits = (e.phone || '').replace(/\D/g, '')
    return searchWords.every(function (w) {
      if (text.includes(w)) return true
      if (!/^\+?[\d-]{3,}$/.test(w)) return false
      var digits = w.replace(/\D/g, '')
      if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2)
      return phoneDigits.includes(digits)
    })
  })

  function handleSort(col) {
    if (sortCol === col) { setSortDir(sortDir === 'asc' ? 'desc' : 'asc') }
    else { setSortCol(col); setSortDir('asc') }
  }
  filtered.sort(function (a, b) {
    var va, vb
    switch (sortCol) {
      case 'emp_code': va = a.emp_code; vb = b.emp_code; break
      case 'name': va = a.name; vb = b.name; break
      case 'phone': va = a.phone || ''; vb = b.phone || ''; break
      case 'department_id': va = deptName(a.department_id); vb = deptName(b.department_id); break
      case 'role': va = a.role; vb = b.role; break
      case 'active': va = a.active ? 1 : 0; vb = b.active ? 1 : 0; break
      case 'dar_required': va = a.dar_required ? 1 : 0; vb = b.dar_required ? 1 : 0; break
      default: va = a.name; vb = b.name
    }
    if (typeof va === 'string') {
      var cmp = va.localeCompare(vb)
      return sortDir === 'asc' ? cmp : -cmp
    }
    return sortDir === 'asc' ? va - vb : vb - va
  })

  var deptCounts = {}
  employees.forEach(function (e) { deptCounts[e.department_id] = (deptCounts[e.department_id] || 0) + 1 })
  var activeCount = employees.filter(function (e) { return e.active }).length
  var inactiveCount = employees.filter(function (e) { return !e.active }).length

  function deptName(id) {
    var d = departments.find(function (d) { return d.id === id })
    return d ? d.name : '—'
  }

  function resetForm() {
    setForm({ name: '', phone: '', department_id: '', role: 'staff', designation: '', date_of_joining: '', dar_required: false, visible_tabs: [], expected_hours: '', continue_enabled: false })
    setFormError('')
  }

  function openAdd() {
    resetForm()
    setEditId(null)
    setShowAdd(true)
  }

  async function openEdit(emp) {
    setForm({
      name: emp.name,
      phone: emp.phone || '',
      department_id: emp.department_id ? String(emp.department_id) : '',
      role: emp.role,
      designation: emp.designation || '',
      date_of_joining: emp.date_of_joining || '',
      dar_required: !!emp.dar_required,
      visible_tabs: emp.visible_tabs || DEFAULT_TABS[emp.role] || DEFAULT_TABS.staff,
      expected_hours: emp.expected_hours != null ? String(emp.expected_hours) : '',
      continue_enabled: !!emp.continue_enabled
    })
    setFormError('')
    setEditId(emp.id)

    if (emp.role === 'manager') {
      var { data } = await supabase
        .from('manager_departments')
        .select('department_id')
        .eq('employee_id', emp.id)
      setMgrDepts((data || []).map(function (d) { return d.department_id }))
    } else {
      setMgrDepts([])
    }
    setShowAdd(true)
  }

  function closeForm() {
    setShowAdd(false)
    setEditId(null)
    resetForm()
  }

  async function handleCreate(e) {
    e.preventDefault()
    setFormError('')

    if (!form.name.trim()) return setFormError('Name is required')
    if (!form.phone || form.phone.replace(/[^0-9]/g, '').length !== 10) {
      return setFormError('Enter a valid 10-digit phone number')
    }
    if (!form.department_id) return setFormError('Select a department')

    var existing = employees.find(function (emp) {
      return emp.phone === form.phone && emp.id !== editId
    })
    if (existing) return setFormError('Phone number already registered to ' + existing.name)

    setSaving(true)

    var { data, error } = await supabase.functions.invoke('create-employee', {
      body: {
        name: form.name.trim(),
        phone: form.phone.replace(/[^0-9]/g, ''),
        department_id: Number(form.department_id),
        role: form.role,
        designation: form.designation.trim() || null,
        date_of_joining: form.date_of_joining || null
      }
    })

    setSaving(false)

    if (error || (data && data.error)) {
      setFormError((data && data.error) || error.message || 'Failed to create employee')
      return
    }

    showToast(form.name.trim() + ' created — initial password: ' + (data.initial_password || 'ambria123'))
    closeForm()
    loadAll()
  }

  async function handleUpdate(e) {
    e.preventDefault()
    setFormError('')

    if (!form.name.trim()) return setFormError('Name is required')
    if (!form.department_id) return setFormError('Select a department')

    setSaving(true)

    var updates = {
      name: form.name.trim(),
      department_id: Number(form.department_id),
      role: form.role,
      designation: form.designation.trim() || null,
      date_of_joining: form.date_of_joining || null,
      dar_required: form.dar_required,
      visible_tabs: form.visible_tabs,
      expected_hours: form.expected_hours ? Number(form.expected_hours) : null,
      continue_enabled: form.continue_enabled
    }

    var { error } = await supabase
      .from('employees')
      .update(updates)
      .eq('id', editId)

    setSaving(false)

    if (error) {
      setFormError(error.message)
      return
    }

    showToast(form.name.trim() + ' updated')
    closeForm()
    loadAll()
  }

  async function handleDeactivate() {
    if (!deactivateTarget) return
    setSaving(true)

    await supabase
      .from('employees')
      .update({ active: false })
      .eq('id', deactivateTarget.id)

    setSaving(false)
    showToast(deactivateTarget.name + ' deactivated')
    setDeactivateTarget(null)
    loadAll()
  }

  async function handleReactivate(emp) {
    setSaving(true)
    await supabase.from('employees').update({ active: true }).eq('id', emp.id)
    setSaving(false)
    showToast(emp.name + ' reactivated')
    loadAll()
  }

  async function handleResetPassword(e) {
    e.preventDefault()
    setResetError('')

    if (newPassword.length < 6) {
      setResetError('Password must be at least 6 characters')
      return
    }

    setSaving(true)

    var { data, error } = await supabase.functions.invoke('reset-password', {
      body: { employee_id: resetId, new_password: newPassword }
    })

    setSaving(false)

    if (error || (data && data.error)) {
      setResetError((data && data.error) || error.message || 'Failed to reset password')
      return
    }

    showToast('Password reset successfully')
    setResetId(null)
    setNewPassword('')
  }

  function exportCSV() {
    var headers = ['Employee Code', 'Name', 'Phone', 'Department', 'Role', 'Designation', 'Date of Joining', 'Status', 'DAR Required']
    var csvRows = [headers.join(',')]

    employees.forEach(function (emp) {
      csvRows.push([
        emp.emp_code,
        '"' + (emp.name || '').replace(/"/g, '""') + '"',
        emp.phone || '',
        '"' + deptName(emp.department_id) + '"',
        emp.role,
        '"' + (emp.designation || '').replace(/"/g, '""') + '"',
        emp.date_of_joining || '',
        emp.active ? 'Active' : 'Inactive',
        emp.dar_required ? 'Yes' : 'No'
      ].join(','))
    })

    var blob = new Blob([csvRows.join('\n')], { type: 'text/csv' })
    var a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'ambria_employees_' + new Date().toISOString().slice(0, 10) + '.csv'
    a.click()
    showToast('CSV exported')
  }

  if (loading) {
    return <p className="text-sm text-gray-400 text-center py-12">Loading…</p>
  }

  return (
    <div>
      {/* Title, then the actions: one row on desktop; on a phone they drop
          below the title, Export and Import side by side and Add Employee
          full width, so every label fits on one line */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Employees</h2>
          <p className="text-xs text-gray-500">
            {activeCount} active · {inactiveCount} inactive
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button
            onClick={exportCSV}
            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-2 text-sm font-medium rounded-lg transition-colors text-gray-700 bg-white border border-gray-300 hover:bg-gray-50"
          >
            <EmpIcon name="download" />
            Export
          </button>
          <button
            onClick={function () { setShowImport(true) }}
            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-2 text-sm font-medium rounded-lg transition-colors text-gray-700 bg-white border border-gray-300 hover:bg-gray-50"
          >
            <EmpIcon name="upload" />
            Import CSV
          </button>
          <button
            onClick={openAdd}
            className="col-span-2 inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-2 text-sm font-medium rounded-lg transition-colors text-white bg-slate-800 hover:bg-slate-900"
          >
            <EmpIcon name="plus" />
            Add Employee
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative min-w-[260px] flex-1 sm:flex-none sm:w-80">
          <svg className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input
            type="text"
            value={search}
            onChange={function (e) { setSearch(e.target.value) }}
            onKeyDown={function (e) { if (e.key === 'Escape') setSearch('') }}
            placeholder="Search name, code, phone, dept…"
            className="w-full pl-9 pr-8 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-slate-700"
          />
          {search && (
            <button onClick={function () { setSearch('') }} aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100">
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </div>
        <DeptPicker departments={departments} value={deptFilter} onChange={setDeptFilter}
          counts={deptCounts} total={employees.length} allLabel="All Departments" className="h-[38px] rounded-lg min-w-52" />
        {(search || deptFilter) && (
          <p className="text-xs text-gray-500">{filtered.length} {filtered.length === 1 ? 'match' : 'matches'}</p>
        )}
      </div>

      {/* Bulk action bar */}
      {selectedCount > 0 && (
        <div className="bg-slate-800 text-white rounded-xl px-4 py-3 mb-4 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm font-medium">{selectedCount} employee{selectedCount > 1 ? 's' : ''} selected</p>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={function () { setBulkAction('department'); setBulkDept('') }}
              className="px-3 py-1.5 text-xs font-semibold bg-white/15 hover:bg-white/25 rounded-lg transition-colors">
              Change Department
            </button>
            <button onClick={function () { setBulkAction('role'); setBulkRole('staff') }}
              className="px-3 py-1.5 text-xs font-semibold bg-white/15 hover:bg-white/25 rounded-lg transition-colors">
              Change Role
            </button>
            <button onClick={function () { setBulkAction('deactivate') }}
              className="px-3 py-1.5 text-xs font-semibold bg-red-500/80 hover:bg-red-500 rounded-lg transition-colors">
              Deactivate All
            </button>
            <button onClick={function () { setBulkAction('reactivate') }}
              className="px-3 py-1.5 text-xs font-semibold bg-emerald-500/80 hover:bg-emerald-500 rounded-lg transition-colors">
              Reactivate All
            </button>
            <button onClick={clearSelection}
              className="px-3 py-1.5 text-xs text-white/50 hover:text-white/80 transition-colors">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th className="px-3 py-3 w-8">
                <input type="checkbox"
                  checked={selectedCount > 0 && selectedCount === filtered.length}
                  onChange={toggleSelectAll}
                  className="rounded border-gray-300 text-slate-800 focus:ring-slate-700 cursor-pointer"
                />
              </th>
              {[
                { key: 'emp_code', label: 'Code' },
                { key: 'name', label: 'Name' },
                { key: 'phone', label: 'Phone' },
                { key: 'department_id', label: 'Department' },
                { key: 'role', label: 'Role' },
                { key: 'active', label: 'Status' },
                { key: 'dar_required', label: 'DAR' }
              ].map(function (col) {
                var arrow = sortCol === col.key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''
                return (
                  <th key={col.key} onClick={function () { handleSort(col.key) }}
                    className="text-left px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none">
                    {col.label}{arrow}
                  </th>
                )
              })}
              <th className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase tracking-wider text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-8 text-sm text-gray-400 italic">
                  {employees.length ? 'No matching employees' : 'No employees yet — add one above'}
                </td>
              </tr>
            ) : filtered.map(function (emp) {
              return (
                <tr key={emp.id} className={'border-b border-gray-100 hover:bg-gray-50' + (!emp.active ? ' opacity-50' : '') + (selected[emp.id] ? ' bg-slate-50' : '')}>
                  <td className="px-3 py-2.5">
                    <input type="checkbox"
                      checked={!!selected[emp.id]}
                      onChange={function () { toggleSelect(emp.id) }}
                      className="rounded border-gray-300 text-slate-800 focus:ring-slate-700 cursor-pointer"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-xs text-gray-400 font-mono">{emp.emp_code}</td>
                  <td className="px-4 py-2.5 font-medium text-gray-900">
                    {emp.name}
                    {emp.designation && (
                      <span className="block text-[11px] text-gray-400 font-normal">{emp.designation}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-gray-500">{emp.phone || '—'}</td>
                  <td className="px-4 py-2.5 text-xs text-gray-600">{deptName(emp.department_id)}</td>
                  <td className="px-4 py-2.5">
                    <span className={'text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ' + roleColor(emp.role)}>
                      {emp.role}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {emp.active ? (
                      <span className="text-[10px] font-bold uppercase text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full">Active</span>
                    ) : (
                      <span className="text-[10px] font-bold uppercase text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">Inactive</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    {emp.dar_required && <span className="text-[10px] font-bold uppercase text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">DAR</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={function () { openEdit(emp) }} className="px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 rounded transition-colors">Edit</button>
                      <button onClick={function () { setResetId(emp.id); setNewPassword(''); setResetError('') }} className="px-2 py-1 text-xs text-amber-600 hover:bg-amber-50 rounded transition-colors">Reset PW</button>
                      {emp.active ? (
                        <button onClick={function () { setDeactivateTarget(emp) }} className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded transition-colors">Deactivate</button>
                      ) : (
                        <button onClick={function () { handleReactivate(emp) }} className="px-2 py-1 text-xs text-emerald-600 hover:bg-emerald-50 rounded transition-colors">Reactivate</button>
                      )}
                      <button onClick={function () { setDeleteTarget(emp); setDeleteResult(null) }} className="px-2 py-1 text-xs text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors">Delete</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* ADD / EDIT MODAL */}
      {showAdd && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4 overflow-y-auto" onClick={closeForm}>
          <div className="bg-white rounded-xl w-full max-w-md shadow-xl my-8 max-h-[85vh] overflow-y-auto" onClick={function (e) { e.stopPropagation() }}>
            <div className="px-5 py-4 border-b border-gray-100">
              <h3 className="text-sm font-bold text-gray-900">{editId ? 'Edit Employee' : 'Add Employee'}</h3>
            </div>
            <form onSubmit={editId ? handleUpdate : handleCreate} className="px-5 py-4 space-y-3">
              <Field label="Full Name *">
                <input type="text" value={form.name} onChange={function (e) { setForm({ ...form, name: e.target.value }) }} className="form-input" autoFocus maxLength={100}/>
              </Field>

              {!editId && (
                <Field label="Phone Number *">
                  <div className="flex">
                    <span className="inline-flex items-center px-2.5 bg-gray-50 border border-r-0 border-gray-300 rounded-l-lg text-xs text-gray-500">+91</span>
                    <input type="tel" inputMode="numeric" maxLength={10} value={form.phone}
                      onChange={function (e) { setForm({ ...form, phone: e.target.value.replace(/[^0-9]/g, '') }) }}
                      className="form-input rounded-l-none flex-1" placeholder="9876543210" />
                  </div>
                </Field>
              )}

              <Field label="Department *">
                <select value={form.department_id} onChange={function (e) { setForm({ ...form, department_id: e.target.value }) }} className="form-input">
                  <option value="">— Select —</option>
                  {departments.map(function (d) { return <option key={d.id} value={d.id}>{d.name}</option> })}
                </select>
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Role">
                  <select value={form.role} onChange={function (e) { setForm({ ...form, role: e.target.value }) }} className="form-input">
                    {ROLES.map(function (r) { return <option key={r} value={r}>{r}</option> })}
                  </select>
                </Field>
                <Field label="Designation">
                  <input type="text" value={form.designation} onChange={function (e) { setForm({ ...form, designation: e.target.value }) }} className="form-input" placeholder="e.g. Chef de Partie" maxLength={100}/>
                </Field>
              </div>

              <Field label="Date of Joining">
                <input type="date" value={form.date_of_joining} onChange={function (e) { setForm({ ...form, date_of_joining: e.target.value }) }} className="form-input" />
              </Field>

              <Field label="Expected Hours/Day">
                <input type="number" value={form.expected_hours} onChange={function (e) { setForm({ ...form, expected_hours: e.target.value }) }} className="form-input" placeholder="9" min="1" max="24" step="0.5" />
              </Field>

              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.dar_required}
                  onChange={function (e) { setForm({ ...form, dar_required: e.target.checked }) }}
                  className="rounded border-gray-300 text-slate-800 focus:ring-slate-700" />
                <span className="text-xs font-medium text-gray-700">DAR Required</span>
                <span className="text-[10px] text-gray-400">— included in daily DAR report</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.continue_enabled}
                  onChange={function (e) { setForm({ ...form, continue_enabled: e.target.checked }) }}
                  className="rounded border-gray-300 text-emerald-700 focus:ring-emerald-600" />
                <span className="text-xs font-medium text-gray-700">Continue</span>
                <span className="text-[10px] text-gray-400">— +1 leave day when session &gt;16h</span>
              </label>

              {editId && form.role === 'manager' && (
                <div>
                  <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1">Managed Departments</p>
                  <div className="flex flex-wrap gap-2">
                    {departments.map(function (d) {
                      var checked = mgrDepts.includes(d.id)
                      return (
                        <label key={d.id} className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={checked}
                            onChange={function () {
                              setMgrDepts(checked ? mgrDepts.filter(function (x) { return x !== d.id }) : mgrDepts.concat(d.id))
                            }}
                            className="rounded border-gray-300 text-slate-800 focus:ring-slate-700" />
                          <span className="text-xs text-gray-700">{d.name}</span>
                        </label>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={mgrDeptSaving}
                    onClick={async function () {
                      setMgrDeptSaving(true)
                      await supabase.from('manager_departments').delete().eq('employee_id', editId)
                      if (mgrDepts.length > 0) {
                        await supabase.from('manager_departments').insert(
                          mgrDepts.map(function (did) { return { employee_id: editId, department_id: did } })
                        )
                      }
                      setMgrDeptSaving(false)
                      showToast('Managed departments saved')
                    }}
                    className="mt-2 px-3 py-1.5 text-xs font-medium text-white bg-slate-700 rounded-lg hover:bg-slate-800 disabled:opacity-40"
                  >
                    {mgrDeptSaving ? 'Saving…' : 'Save Departments'}
                  </button>
                </div>
              )}

              {editId && (
                <div>
                  <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1">Visible Tabs</p>
                  <div className="flex flex-wrap gap-2">
                    {TAB_OPTIONS.map(function (tab) {
                      var checked = (form.visible_tabs || []).includes(tab.id)
                      return (
                        <label key={tab.id} className="flex items-center gap-1.5 cursor-pointer">
                          <input type="checkbox" checked={checked} onChange={function () {
                            var current = form.visible_tabs || []
                            var next = checked
                              ? current.filter(function (t) { return t !== tab.id })
                              : current.concat([tab.id])
                            setForm({ ...form, visible_tabs: next })
                          }} className="rounded border-gray-300 text-slate-800 focus:ring-slate-700" />
                          <span className="text-xs text-gray-700">{tab.label}</span>
                        </label>
                      )
                    })}
                  </div>
                  <button type="button" onClick={function () {
                    setForm({ ...form, visible_tabs: DEFAULT_TABS[form.role] || DEFAULT_TABS.staff })
                  }} className="text-[10px] text-blue-600 mt-1 hover:underline">
                    Reset to default for {form.role}
                  </button>
                </div>
              )}

              {formError && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg">
                  <p className="text-xs text-red-600">{formError}</p>
                </div>
              )}

              {!editId && (
                <p className="text-[11px] text-gray-400">
                  Initial password will be set to <strong>ambria123</strong> — employee should change it on first login.
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={closeForm} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm text-white bg-slate-800 rounded-lg hover:bg-slate-900 disabled:opacity-40 transition-colors font-medium">
                  {saving ? 'Saving…' : editId ? 'Update' : 'Create Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET PASSWORD MODAL */}
      {resetId && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setResetId(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl" onClick={function (e) { e.stopPropagation() }}>
            <div className="px-5 py-4 border-b border-gray-100">
              <h3 className="text-sm font-bold text-gray-900">Reset Password</h3>
            </div>
            <form onSubmit={handleResetPassword} className="px-5 py-4 space-y-3">
              <Field label="New Password">
                <input type="text" value={newPassword} onChange={function (e) { setNewPassword(e.target.value) }} className="form-input" placeholder="Min 6 characters" autoFocus />
              </Field>

              {resetError && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg">
                  <p className="text-xs text-red-600">{resetError}</p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={function () { setResetId(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-40 transition-colors font-medium">
                  {saving ? 'Resetting…' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DEACTIVATE CONFIRMATION */}
      {deactivateTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setDeactivateTarget(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5" onClick={function (e) { e.stopPropagation() }}>
            <h3 className="text-sm font-bold text-gray-900 mb-2">Deactivate Employee</h3>
            <p className="text-sm text-gray-600 mb-4">
              Are you sure you want to deactivate <strong>{deactivateTarget.name}</strong>? They will not be able to log in or punch attendance.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={function () { setDeactivateTarget(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={handleDeactivate} disabled={saving} className="px-4 py-2 text-sm text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-40 transition-colors font-medium">
                {saving ? 'Deactivating…' : 'Deactivate'}
              </button>
            </div>
          </div>
        </div>
      )}
      {deleteTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setDeleteTarget(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5" onClick={function (e) { e.stopPropagation() }}>
            <h3 className="text-sm font-bold text-red-600 mb-2">Permanently Delete Employee</h3>
            <p className="text-sm text-gray-600 mb-3">
              Delete <strong>{deleteTarget.name}</strong> ({deleteTarget.emp_code}) forever?
            </p>
            <p className="text-xs text-gray-500 mb-4">
              This will also remove all their punches, claims, overrides, and auth account. This cannot be undone.
            </p>
            {deleteResult && (
              <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg mb-3">
                <p className="text-xs text-red-600">{deleteResult}</p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={function () { setDeleteTarget(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={async function () {
                setSaving(true)
                setDeleteResult(null)
                var { data, error } = await supabase.rpc('delete_employee', { p_employee_id: deleteTarget.id })
                setSaving(false)
                if (error || (data && data.error)) {
                  setDeleteResult((data && data.error) || error.message)
                  return
                }
                showToast(deleteTarget.name + ' deleted — ' + (data.punches_removed || 0) + ' punches, ' + (data.claims_removed || 0) + ' claims removed')
                setDeleteTarget(null)
                loadAll()
              }} disabled={saving} className="px-4 py-2 text-sm text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-40 transition-colors font-medium">
                {saving ? 'Deleting…' : 'Delete Forever'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK ACTION MODALS */}
      {bulkAction === 'deactivate' && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setBulkAction(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5" onClick={function (e) { e.stopPropagation() }}>
            <h3 className="text-sm font-bold text-red-600 mb-2">Bulk Deactivate</h3>
            <p className="text-sm text-gray-600 mb-4">
              Deactivate <strong>{selectedCount}</strong> selected employee{selectedCount > 1 ? 's' : ''}? They will not be able to log in or punch.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={function () { setBulkAction(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={handleBulkDeactivate} disabled={bulkSaving} className="px-4 py-2 text-sm text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-40 transition-colors font-medium">
                {bulkSaving ? 'Processing…' : 'Deactivate ' + selectedCount}
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkAction === 'reactivate' && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setBulkAction(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5" onClick={function (e) { e.stopPropagation() }}>
            <h3 className="text-sm font-bold text-emerald-600 mb-2">Bulk Reactivate</h3>
            <p className="text-sm text-gray-600 mb-4">
              Reactivate <strong>{selectedCount}</strong> selected employee{selectedCount > 1 ? 's' : ''}? They will be able to log in and punch again.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={function () { setBulkAction(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={handleBulkReactivate} disabled={bulkSaving} className="px-4 py-2 text-sm text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40 transition-colors font-medium">
                {bulkSaving ? 'Processing…' : 'Reactivate ' + selectedCount}
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkAction === 'department' && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setBulkAction(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5" onClick={function (e) { e.stopPropagation() }}>
            <h3 className="text-sm font-bold text-gray-900 mb-3">Change Department</h3>
            <p className="text-xs text-gray-500 mb-3">Move {selectedCount} employee{selectedCount > 1 ? 's' : ''} to:</p>
            <select value={bulkDept} onChange={function (e) { setBulkDept(e.target.value) }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-slate-700">
              <option value="">— Select Department —</option>
              {departments.map(function (d) { return <option key={d.id} value={d.id}>{d.name}</option> })}
            </select>
            <div className="flex justify-end gap-2">
              <button onClick={function () { setBulkAction(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={handleBulkDepartment} disabled={bulkSaving || !bulkDept} className="px-4 py-2 text-sm text-white bg-slate-800 rounded-lg hover:bg-slate-900 disabled:opacity-40 transition-colors font-medium">
                {bulkSaving ? 'Processing…' : 'Reassign ' + selectedCount}
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkAction === 'role' && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={function () { setBulkAction(null) }}>
          <div className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5" onClick={function (e) { e.stopPropagation() }}>
            <h3 className="text-sm font-bold text-gray-900 mb-3">Change Role</h3>
            <p className="text-xs text-gray-500 mb-3">Set role for {selectedCount} employee{selectedCount > 1 ? 's' : ''}:</p>
            <select value={bulkRole} onChange={function (e) { setBulkRole(e.target.value) }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-slate-700">
              {ROLES.map(function (r) { return <option key={r} value={r}>{r}</option> })}
            </select>
            <div className="flex justify-end gap-2">
              <button onClick={function () { setBulkAction(null) }} className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">Cancel</button>
              <button onClick={handleBulkRole} disabled={bulkSaving} className="px-4 py-2 text-sm text-white bg-slate-800 rounded-lg hover:bg-slate-900 disabled:opacity-40 transition-colors font-medium">
                {bulkSaving ? 'Processing…' : 'Update ' + selectedCount}
              </button>
            </div>
          </div>
        </div>
      )}

      {showImport && (
        <EmployeeImport
          departments={departments}
          onClose={function () { setShowImport(false) }}
          onDone={function () { setShowImport(false); loadAll() }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 bg-slate-800 text-white px-5 py-3 rounded-xl text-sm shadow-lg z-50">
          {toast}
        </div>
      )}

      <style>{`
        .form-input {
          width: 100%;
          padding: 0.5rem 0.75rem;
          border: 1px solid #d1d5db;
          border-radius: 0.5rem;
          font-size: 0.875rem;
          outline: none;
        }
        .form-input:focus {
          box-shadow: 0 0 0 2px rgba(30,41,59,0.3);
          border-color: transparent;
        }
      `}</style>
    </div>
  )
}

function Field({ label, children }) {
  return (
    <div>
      <label className="block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1">{label}</label>
      {children}
    </div>
  )
}

function roleColor(role) {
  if (role === 'admin') return 'bg-purple-50 text-purple-700'
  if (role === 'manager') return 'bg-blue-50 text-blue-700'
  if (role === 'supervisor') return 'bg-amber-50 text-amber-700'
  return 'bg-gray-100 text-gray-600'
}

// Line icons for the Export / Import / Add buttons
function EmpIcon({ name }) {
  var paths = {
    download: <><path d="M12 4v11" /><path d="M7 10l5 5 5-5" /><path d="M5 20h14" /></>,
    upload: <><path d="M12 20V9" /><path d="M7 14l5-5 5 5" /><path d="M5 4h14" /></>,
    plus: <path d="M12 5v14M5 12h14" />
  }
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
  )
}
