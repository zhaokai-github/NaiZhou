// 云端工作区配置。
// 1. 在 Supabase 执行 supabase/schema.sql
// 2. 把 Project URL（只到 .supabase.co，不要带 /rest/v1/）和 Publishable key 填到下面
// 3. 不要填 secret / service_role key（那个只能留在服务端）
//
// supabaseLibUrl 可以是 CDN，也可以是你上传到 assets/supabase.js 的本地文件：
//   supabaseLibUrl: 'assets/supabase.js'
window.NZ_CONFIG = {
  supabaseUrl: 'https://cbupviqjwnwmgqtzhhwq.supabase.co',
  supabaseAnonKey: 'sb_publishable_QDV_yI172erIBn217CUn7Q_zo3fOcdZ',
  supabaseLibUrl: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
};
