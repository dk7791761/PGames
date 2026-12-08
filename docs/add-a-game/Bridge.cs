// Game -> page. Copy into Assets/Scripts/ unchanged.

using System.Runtime.InteropServices;
using UnityEngine;

public static class Bridge
{
#if UNITY_WEBGL && !UNITY_EDITOR
    [DllImport("__Internal")]
    static extern void PiBridge_Post(string json);
#endif

    public static void Post(string json)
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        PiBridge_Post(json);
#else
        Debug.Log("[bridge] " + json);
#endif
    }
}
