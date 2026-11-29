/**
 * Jest 配置（M1 文档 §4.1：jest-expo preset）。
 * moduleNameMapper 使 jest 与 tsconfig 的 @/* 路径别名保持一致。
 * M2：reanimated 映射到官方 mock（冒烟测试经 RootNavigator→PlayerScreen 引入，
 * 真实包在 jest 环境下报 loadUnpackersWithCode 未定义；业务单测不依赖动画细节）。
 * Task 6：jest-expo 把 tsconfig paths 转 moduleNameMapper，react-native 类型入口映射
 * （modules/ 工程外 tsc 解析用）会被 jest 当运行时模块加载 .d.ts 致崩；
 * 项目级同名键覆盖回真包（jest 合并口径项目优先），tsc 仍走 tsconfig 类型映射。
 */
module.exports = {
  preset: 'jest-expo',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^react-native$': '<rootDir>/node_modules/react-native',
    '^react-native-reanimated$': 'react-native-reanimated/mock',
  },
};
