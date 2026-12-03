// Bảng công theo ngày: mỗi nhân viên một hàng, mỗi cột là một ngày trong tháng.
// Ô hiển thị số giờ làm, tô màu theo đủ giờ / thiếu giờ / tăng ca; rê chuột (hoặc bấm) để xem chi tiết.
import React, { useMemo, useState } from 'react';
import { tone } from './constants';

const WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WEEKDAY_LONG = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const OT_TYPES = { WEEKDAY_15: 'Ngày thường (x1,5)', SUNDAY_2: 'Chủ nhật (x2)', SUNDAY_NIGHT_35: 'Chủ nhật sau 17h (x3,5)' };
const LEGEND = [
  ['full', 'Đủ giờ'], ['short', 'Thiếu giờ'], ['overtime', 'Tăng ca'], ['open', 'Chưa chấm công ra'], ['leave', 'Nghỉ phép']
];

const fmtNum = n => String(Number(Number(n).toFixed(1))).replace('.', ',');
const fmtDur = hours => {
  const total = Math.round(Math.abs(hours) * 60);
  const h = Math.floor(total / 60), m = total % 60;
  if (!h && !m) return '0 phút';
  return [h ? `${h} giờ` : '', m ? `${m} phút` : ''].filter(Boolean).join(' ');
};
const hhmm = value => value
  ? new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })
  : '—';
const otCell = hours => (Number(hours) > 0 ? `${fmtNum(hours)} giờ` : '—');
const vnToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

function statusText(day, date, today) {
  if (!day) return date > today ? '' : 'Không có dữ liệu chấm công';
  const total = day.workedHours + day.extraHours;
  switch (day.status) {
    case 'overtime': return 'Tăng ca';
    case 'open': return date === today ? 'Đang làm việc' : 'Chưa chấm công ra';
    case 'full': return 'Đủ giờ';
    case 'short': return `Thiếu ${fmtDur(day.requiredHours - total)}`;
    case 'leave': return 'Nghỉ phép';
    case 'off': return 'Không tính công';
    default: return date > today ? '' : 'Không có dữ liệu chấm công';
  }
}

function cellContent(day) {
  if (!day) return null;
  // Ô chỉ hiện tối đa số giờ chuẩn (đủ giờ = 8); phần dư không cộng thêm, giờ tăng ca hiện riêng bằng số nhỏ “+”.
  const total = Math.min(day.workedHours + day.extraHours, day.requiredHours);
  if (day.status === 'leave') return <span className="ts-main">P</span>;
  if (day.status === 'open') return <span className="ts-main">…</span>;
  return <>
    {(total > 0 || day.status !== 'overtime') && day.status !== 'none' && <span className="ts-main">{fmtNum(total)}</span>}
    {day.overtimeHours > 0 && <span className="ts-ot">+{fmtNum(day.overtimeHours)}</span>}
  </>;
}

function Tooltip({ info, today }) {
  const { rect, row, date, day } = info;
  const d = new Date(`${date}T00:00:00Z`);
  const label = `${WEEKDAY_LONG[d.getUTCDay()]}, ${date.split('-').reverse().join('/')}`;
  const status = day?.status || 'none';
  const total = day ? day.workedHours + day.extraHours : 0;
  const hasWork = day && day.checkIn && day.checkOut;
  const below = rect.bottom + 330 < window.innerHeight || rect.top < 330;
  const style = {
    left: Math.max(8, Math.min(rect.left + rect.width / 2 - 160, window.innerWidth - 328)),
    ...(below ? { top: rect.bottom + 8 } : { bottom: window.innerHeight - rect.top + 8 })
  };
  const diff = hasWork ? total - day.requiredHours : 0;
  return <div className="ts-tip" style={style} role="tooltip">
    <div className="ts-tip-head"><b>{row.fullName}</b><span>{label}</span></div>
    <div className={`ts-tip-status ${status}`}>{statusText(day, date, today) || 'Chưa đến ngày'}</div>
    {day && <dl>
      {(day.checkIn || day.checkOut) && <><dt>Giờ vào</dt><dd>{hhmm(day.checkIn)}</dd><dt>Giờ ra</dt><dd>{hhmm(day.checkOut)}</dd></>}
      {day.locationName && <><dt>Chi nhánh</dt><dd>{day.locationName}</dd></>}
      {hasWork && <><dt>Giờ làm</dt><dd>{fmtDur(day.workedHours)}{day.lunchHours > 0 ? ` (đã trừ ${fmtDur(day.lunchHours)} nghỉ trưa)` : ''}</dd></>}
      {day.extraHours > 0 && <><dt>Giờ cộng thêm</dt><dd>+{fmtDur(day.extraHours)}{day.extraReason ? ` — ${day.extraReason}` : ''}</dd></>}
      {day.checkIn && <><dt>Giờ chuẩn</dt><dd>{fmtDur(day.requiredHours)}{hasWork && Math.abs(diff) >= 1 / 120 ? ` · ${diff > 0 ? 'dư' : 'thiếu'} ${fmtDur(diff)}` : ''}</dd></>}
      {day.overtime.map((o, i) => <React.Fragment key={i}>
        <dt>{day.overtime.length > 1 ? `Tăng ca ${i + 1}` : 'Tăng ca đã duyệt'}</dt>
        <dd>{fmtDur(o.hours)} · {OT_TYPES[o.type] || 'Chưa phân loại'}{o.reason ? ` — ${o.reason}` : ''}</dd>
      </React.Fragment>)}
      {day.leave && <><dt>Nghỉ phép</dt><dd>Đơn nghỉ phép đã duyệt</dd></>}
      {day.checkIn && <><dt>Số công</dt><dd>{day.workFraction ?? 1}</dd><dt>Hình thức</dt><dd>{day.manual ? 'Thủ công' : 'GPS'}</dd></>}
      {day.notes.length > 0 && <><dt>Ghi chú</dt><dd>{day.notes.join(' · ')}</dd></>}
    </dl>}
  </div>;
}

export default function TimesheetGrid({ rows }) {
  const [tip, setTip] = useState(null);
  const month = rows[0]?.month || '';
  const today = vnToday();

  const days = useMemo(() => {
    if (!month) return [];
    const [y, m] = month.split('-').map(Number);
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return Array.from({ length: count }, (_, i) => {
      const n = i + 1;
      return { n, date: `${month}-${String(n).padStart(2, '0')}`, weekday: new Date(Date.UTC(y, m - 1, n)).getUTCDay() };
    });
  }, [month]);

  const show = (event, row, date) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({ rect, row, date, day: row.days?.[date] || null });
  };
  const hide = () => setTip(null);

  return <div className="ts-wrap" onScroll={hide}>
    <div className="ts-legend">
      {LEGEND.map(([key, text]) => <span key={key}><i className={`ts-swatch ${key}`} />{text}</span>)}
      <small>Giờ chuẩn 8 giờ/ngày (đã trừ nghỉ trưa 12:00–13:00). Ô đủ giờ luôn hiện 8; số nhỏ “+” là giờ tăng ca đã duyệt.</small>
    </div>
    <table className="ts-grid">
      <thead>
        <tr>
          <th className="ts-name">Nhân viên</th>
          {days.map(d => <th key={d.n} className={`ts-day${d.weekday === 0 ? ' sun' : d.weekday === 6 ? ' sat' : ''}${d.date === today ? ' today' : ''}`}>
            <b>{d.n}</b><span>{WEEKDAY_SHORT[d.weekday]}</span>
          </th>)}
          <th className="ts-sum">Công</th>
          <th className="ts-sum">Tăng ca<small>x1,5</small></th>
          <th className="ts-sum">Tăng ca<small>x2</small></th>
          <th className="ts-sum">Tăng ca<small>x3,5</small></th>
          <th className="ts-sum">Nghỉ</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => {
          return <tr key={row.id}>
            <td className="ts-name">
              <div className="person-cell">
                <span className={`table-avatar ${tone(row.fullName)}`}>{(row.fullName || 'N').slice(0, 1).toUpperCase()}</span>
                <span><b>{row.fullName}</b><small>{[row.employeeCode, row.department].filter(Boolean).join(' · ') || '—'}</small></span>
              </div>
            </td>
            {days.map(d => {
              const day = row.days?.[d.date];
              const cls = day ? day.status : (d.date > today ? 'future' : 'none');
              return <td key={d.n} className={`ts-td${d.weekday === 0 ? ' sun' : d.weekday === 6 ? ' sat' : ''}${d.date === today ? ' today' : ''}`}>
                <button type="button" className={`ts-cell ${cls}`} aria-label={`${row.fullName}, ngày ${d.n}: ${statusText(day, d.date, today) || 'chưa đến ngày'}`}
                  onMouseEnter={e => show(e, row, d.date)} onFocus={e => show(e, row, d.date)}
                  onClick={e => show(e, row, d.date)} onMouseLeave={hide} onBlur={hide}>
                  {cellContent(day)}
                </button>
              </td>;
            })}
            <td className="ts-sum"><b>{row.totalWorkDays}</b></td>
            <td className="ts-sum">{otCell(row.overtimeWeekday15)}</td>
            <td className="ts-sum">{otCell(row.overtimeSunday2)}</td>
            <td className="ts-sum">{otCell(row.overtimeSundayNight35)}</td>
            <td className="ts-sum">{row.leaveDays}</td>
          </tr>;
        })}
      </tbody>
    </table>
    {tip && <Tooltip info={tip} today={today} />}
  </div>;
}
