<script setup lang="ts">
/**
 * 单例宿主：常驻挂载于 `App.vue`。
 *
 * 选择器组件自己消费 `useResourcePicker()` 的全局状态，
 * 这里只提供一个稳定的挂载点，任何深层组件都能用 `openResourcePicker()` 唤起。
 */
import OAResourcePicker from './OAResourcePicker.vue';
</script>

<template>
  <OAResourcePicker />
</template>

