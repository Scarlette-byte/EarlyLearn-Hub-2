import { SKILL_LEVELS, getSkillLevelMeta } from '../../lib/progressFlowService.js';
import { Loader } from '../ui/index.js';
import Icon from '../Icons.jsx';
import { PlayfulIcon } from '../KidIllustrations.jsx';

export default function ParentProgressView({
  childName = 'Your Child',
  adviserName = 'Day Care Teacher',
  overview = null,
  loading = false,
  error = '',
  onRefresh,
  onBackHome,
  onOpenActivities,
}) {
  const teacherDisplay = overview?.teacher_name || adviserName || 'Day Care Teacher';
  const lastUpdatedText = overview?.last_updated_at
    ? new Date(overview.last_updated_at).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;

  const topics = overview?.topics || [];
  const latestFeedback = overview?.latest_feedback || null;
  const badges = overview?.badges || [];
  const weekly = overview?.weekly_summary || {};

  return (
    <div className="space-y-5 text-left max-w-5xl mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={onBackHome}
          className="min-h-[44px] px-4 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] font-extrabold text-xs border border-purple-100 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
        >
          <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
          <span>Back to Home</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenActivities}
            className="min-h-[44px] px-4 py-2 rounded-full bg-[#1E3F2B] hover:bg-[#163020] text-white font-extrabold text-xs border-none cursor-pointer"
          >
            Go to Class Activities →
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[44px] px-3.5 py-2 rounded-full bg-white hover:bg-[#FAF5EC] text-[#1E3F2B] font-bold text-xs border border-[#E5DCC9] cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Main Header Banner */}
      <div className="bg-[#FAF5EC] rounded-[26px] p-5 sm:p-6 border border-[#E5DCC9] shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <span className="inline-block px-3 py-0.5 rounded-full bg-[#DCEBDD] text-[#1E3F2B] text-[11px] font-black tracking-wide uppercase">
            Curriculum Learning Progress
          </span>
          <h2 className="font-baloo text-2xl sm:text-3xl font-black text-[#1E3F2B] m-0">
            {childName}&apos;s Progress
          </h2>
          <p className="text-xs sm:text-sm font-bold text-[#4A594C] m-0">
            Updated by Teacher {teacherDisplay}
            {lastUpdatedText ? ` • ${lastUpdatedText}` : ' • Waiting for first checked activity'}
          </p>
        </div>

        {/* Computed This Week Summary */}
        <div className="bg-white rounded-2xl p-4 border border-[#E5DCC9] min-w-[230px] space-y-1 text-xs">
          <div className="font-extrabold text-[#1E3F2B] uppercase tracking-wider text-[11px]">
            This Week Summary
          </div>
          <div className="font-bold text-slate-800">
            Activities checked this week:{' '}
            <span className="text-[#1E3F2B] font-black">{weekly.activities_finished_this_week ?? 0}</span>
          </div>
          {weekly.strongest_topic && (
            <div className="text-slate-600">
              Strongest topic: <strong className="text-emerald-800">{weekly.strongest_topic}</strong>
            </div>
          )}
          {weekly.practice_topic && (
            <div className="text-slate-600">
              Good to practice: <strong className="text-amber-900">{weekly.practice_topic}</strong>
            </div>
          )}
        </div>
      </div>

      {/* 4-Level Legend */}
      <div className="bg-white rounded-[22px] p-4 border border-[#E5DCC9] space-y-2">
        <div className="text-xs font-extrabold text-[#1E3F2B]">How Skill Levels Work</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {SKILL_LEVELS.map((lvl) => (
            <div key={lvl.code} className={`p-2.5 rounded-xl border ${lvl.badgeClass}`}>
              <div className="font-extrabold">{lvl.label}</div>
              <div className="text-[11px] opacity-90 mt-0.5">
                {lvl.code === 'not_yet' && 'Just starting to explore this skill'}
                {lvl.code === 'emerging' && 'Shows early signs with guidance'}
                {lvl.code === 'developing' && 'Practices well with occasional help'}
                {lvl.code === 'mastered' && 'Does this independently and consistently'}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div aria-live="polite">
        {error && (
          <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
            {error}
          </div>
        )}
      </div>

      {loading ? (
        <div className="bg-white rounded-[26px] p-8 border border-[#EDE8F5]">
          <Loader label={`Loading ${childName}'s curriculum progress...`} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Topic & Skill Breakdown (8 cols) */}
          <div className="lg:col-span-8 space-y-4">
            {topics.length === 0 ? (
              <div className="bg-white rounded-[26px] p-7 border border-[#E5DCC9] text-center space-y-2.5">
                <div className="flex justify-center">
                  <PlayfulIcon name="seedling" size={32} label="Progress waiting" />
                </div>
                <h3 className="font-baloo text-lg font-extrabold text-[#1E3F2B] m-0">
                  No Curriculum Topics Rated Yet
                </h3>
                <p className="text-xs sm:text-sm text-[#4A594C] max-w-md mx-auto m-0">
                  Once Teacher {teacherDisplay} assigns a weekly topic to your class and checks {childName}&apos;s submitted photo or video, you&apos;ll see each skill&apos;s level right here.
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onOpenActivities}
                    className="min-h-[44px] px-5 py-2 rounded-full bg-[#1E3F2B] text-white font-bold text-xs border-none cursor-pointer"
                  >
                    View Assigned Activities
                  </button>
                </div>
              </div>
            ) : (
              topics.map((topic) => {
                const topicMeta = getSkillLevelMeta(topic.level_code);
                const pct = topic.progress_pct ?? 0;
                return (
                  <article
                    key={topic.topic_id}
                    className="bg-white rounded-[24px] p-5 border border-[#EDE8F5] shadow-2xs space-y-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[#7A748A]">
                          {topic.quarter && (
                            <span className="px-2 py-0.5 rounded-full bg-[#FAF5EC] border border-[#E5DCC9] text-[#1E3F2B]">
                              Quarter {topic.quarter}
                            </span>
                          )}
                          {topic.week_label && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                              {topic.week_label}
                            </span>
                          )}
                          {topic.theme && <span className="uppercase">{topic.theme}</span>}
                        </div>
                        <h3 className="font-baloo text-lg font-black text-[#2D2A3E] m-0 mt-1">
                          {topic.title}
                        </h3>
                      </div>

                      <span className={`px-3 py-1 rounded-full border text-xs font-extrabold ${topicMeta.badgeClass}`}>
                        {topic.level_label || 'Not rated yet'}
                        {topic.progress_pct !== null && topic.progress_pct !== undefined ? ` • ${pct}%` : ''}
                      </span>
                    </div>

                    <div className="w-full h-2.5 rounded-full bg-[#ECE6F6] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${topicMeta.barClass}`}
                        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                      />
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="text-[11px] font-extrabold text-[#7A748A] uppercase tracking-wider">
                        Observable Skills ({topic.rated_skills_count ?? 0} of {topic.total_skills_count ?? (topic.skills || []).length} rated)
                      </div>
                      {(topic.skills || []).length === 0 ? (
                        <p className="text-xs text-slate-500 m-0">No observable skills listed under this topic yet.</p>
                      ) : (
                        <ul className="space-y-2 list-none p-0 m-0">
                          {topic.skills.map((sk) => {
                            const skMeta = getSkillLevelMeta(sk.level_code);
                            return (
                              <li
                                key={sk.skill_id}
                                className="p-3 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-[#2D2A3E]">{sk.title}</div>
                                  {sk.eccd_reference && (
                                    <div className="text-[11px] text-[#7A748A] mt-0.5">{sk.eccd_reference}</div>
                                  )}
                                </div>
                                <span className={`px-3 py-1 rounded-full border text-[11px] font-extrabold shrink-0 ${skMeta.badgeClass}`}>
                                  {sk.level_label || 'Not rated yet'}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Right: Teacher Feedback & Earned Badges (4 cols) */}
          <div className="lg:col-span-4 space-y-4">
            {/* Teacher Feedback Card */}
            <section className="bg-white rounded-[24px] p-5 border border-[#E5DCC9] shadow-2xs space-y-3">
              <div className="flex items-center gap-2">
                <PlayfulIcon name="teacher" size={20} blob={false} />
                <h3 className="font-baloo text-base font-black text-[#1E3F2B] m-0">
                  Teacher Feedback
                </h3>
              </div>

              {latestFeedback ? (
                <div className="p-3.5 rounded-2xl bg-[#FAF5EC] border border-[#E5DCC9] space-y-2 text-xs">
                  <div className="font-extrabold text-[#1E3F2B]">
                    {latestFeedback.topic_title || latestFeedback.assignment_title || 'Recent Activity'}
                  </div>
                  <p className="text-[#2D2A3E] leading-relaxed m-0">
                    {latestFeedback.comment || 'Checked with updated skill ratings.'}
                  </p>
                  <div className="text-[11px] font-bold text-[#7A748A]">
                    From Teacher {latestFeedback.teacher_name || teacherDisplay}
                    {latestFeedback.sent_at
                      ? ` • ${new Date(latestFeedback.sent_at).toLocaleDateString()}`
                      : ''}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#7A748A] m-0 leading-relaxed">
                  Teacher comments from your child&apos;s checked activities will appear here once Teacher {teacherDisplay} reviews a submission.
                </p>
              )}
            </section>

            {/* Badges Card (Server-Awarded, Read-Only) */}
            <section className="bg-white rounded-[24px] p-5 border border-[#EDE8F5] shadow-2xs space-y-3">
              <div className="flex items-center gap-2">
                <PlayfulIcon name="trophy" size={20} blob={false} />
                <h3 className="font-baloo text-base font-black text-[#1E3F2B] m-0">
                  Earned Badges ({badges.length})
                </h3>
              </div>

              {badges.length === 0 ? (
                <p className="text-xs text-[#7A748A] m-0 leading-relaxed">
                  Badges are earned automatically when your child finishes their first checked activity or masters all skills in a topic.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {badges.map((b) => (
                    <div
                      key={b.id}
                      className="p-3 rounded-2xl bg-amber-50/80 border border-amber-200 flex items-start gap-2.5 text-xs"
                    >
                      <div className="w-9 h-9 rounded-xl bg-white border border-amber-300 flex items-center justify-center shrink-0">
                        <PlayfulIcon name={b.icon_key === 'crown' ? 'star' : 'trophy'} size={20} blob={false} />
                      </div>
                      <div className="min-w-0">
                        <div className="font-extrabold text-amber-950">{b.title}</div>
                        <div className="text-[11px] text-amber-900/80 mt-0.5">{b.description}</div>
                        {b.earned_at && (
                          <div className="text-[10px] font-bold text-amber-800/70 mt-1">
                            Earned {new Date(b.earned_at).toLocaleDateString()}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
