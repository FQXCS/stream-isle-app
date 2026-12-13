/**
 * Gradle daemon 堆参数注入插件：prebuild 会整目录重建 android/，模板生成的
 * gradle.properties 固定为默认值（-Xmx2048m -XX:MaxMetaspaceSize=512m），手改会被模板
 * 覆盖（CI 的 prebuild 漂移断言会拦截）。R3 遥控模块合入后依赖 dex 量增长，
 * mobile-ci 的 :app:mergeExtDexDebug 在 2048m 堆下 java.lang.OutOfMemoryError，
 * 故由 plugin 在 prebuild 时统一抬高 daemon 堆，保证本地与 CI 构建环境一致。
 * 注：以 CJS .js 落位（expo 配置加载器只转译 app.config.ts 入口本身，require 的模块须为 js）。
 */
const { withGradleProperties } = require('@expo/config-plugins');

// 默认堆参数：4G 堆足够当前依赖集合的 D8 dex 合并（CI runner 内存 16G，余量充足）
const DEFAULT_JVM_ARGS = '-Xmx4096m -XX:MaxMetaspaceSize=1024m';

const withGradleJvmArgs = (config, props = {}) => {
  const jvmArgs = props.jvmArgs || DEFAULT_JVM_ARGS;
  return withGradleProperties(config, (cfg) => {
    const items = cfg.modResults;
    const existing = items.find(
      (item) => item.type === 'property' && item.key === 'org.gradle.jvmargs',
    );
    if (existing) {
      existing.value = jvmArgs;
    } else {
      items.push({ type: 'property', key: 'org.gradle.jvmargs', value: jvmArgs });
    }
    return cfg;
  });
};

module.exports = withGradleJvmArgs;
