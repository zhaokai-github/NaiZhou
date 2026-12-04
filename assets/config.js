// 共享模式配置。
// 1. 在 Supabase 建好项目并执行 supabase/schema.sql
// 2. 把 Project URL 和 anon public key 填到下面
// 3. 不要填 service_role key（那个只能留在服务端）
//
// 留空时，网页仍然可以本地使用；点“共享”会用本机模拟共享（只适合同一浏览器标签页测试）。
window.NZ_CONFIG = {
  supabaseUrl: 'https://cbupviqjwnwmgqtzhhwq.supabase.co/rest/v1/',
  supabaseAnonKey: 'sb_publishable_QDV_yI172erIBn217CUn7Q_zo3fOcdZ',
  supabaseLibUrl: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
};
